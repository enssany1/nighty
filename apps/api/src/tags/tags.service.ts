import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../database/prisma.service";
import { attachmentIdsIn, extractPlainText, validateEditorDocument } from "../common/editor-document";

const POST_COMPLETION_MINUTES = 15;

/** Turns what people type ("#Network Issues") into a Tag name ("network-issues"). */
export function normalizeTagName(value: string): string {
  const normalized = value.trim().replace(/^#+/, "").trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  if (!normalized) throw new BadRequestException("Enter a Tag name");
  if (normalized.length > 80) throw new BadRequestException("Tag names can be at most 80 characters");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(normalized)) throw new BadRequestException("Tag names use English letters, numbers and hyphens, for example network-issues");
  return normalized;
}

@Injectable()
export class TagsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  list(teamId: string) {
    return this.prisma.tag.findMany({
      where: { teamId },
      orderBy: { position: "asc" },
      include: { _count: { select: { posts: true, entries: true } } },
    });
  }

  async create(teamId: string, actorUserId: string, nameInput: string) {
    const name = normalizeTagName(nameInput);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const last = await tx.tag.aggregate({ where: { teamId }, _max: { position: true } });
        const tag = await tx.tag.create({ data: { teamId, name, position: (last._max.position ?? 0) + 1 } });
        await tx.auditEvent.create({ data: { actorUserId, action: "TAG_CREATED", entityType: "Tag", entityId: tag.id, after: tag } });
        return tag;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("Tag name already exists");
      throw error;
    }
  }

  async update(teamId: string, actorUserId: string, id: string, input: { name?: string; archived?: boolean }) {
    const current = await this.prisma.tag.findFirst({ where: { id, teamId } });
    if (!current) throw new NotFoundException("Tag not found");
    const updated = await this.prisma.tag.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: normalizeTagName(input.name) } : {}),
        ...(input.archived !== undefined ? { status: input.archived ? "ARCHIVED" : "ACTIVE" } : {}),
      },
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("Tag name already exists");
      throw error;
    });
    await this.prisma.auditEvent.create({ data: { actorUserId, action: "TAG_UPDATED", entityType: "Tag", entityId: id, before: current, after: updated } });
    return updated;
  }

  async reorder(teamId: string, actorUserId: string, tagIds: string[]) {
    return this.prisma.$transaction(async (tx) => {
      const tags = await tx.tag.findMany({ where: { teamId }, orderBy: { position: "asc" } });
      if (tagIds.length !== tags.length || new Set(tagIds).size !== tags.length || tags.some((tag) => !tagIds.includes(tag.id))) {
        throw new BadRequestException("Reorder must contain every Tag exactly once");
      }
      for (const [index, id] of tagIds.entries()) await tx.tag.update({ where: { id }, data: { position: 10_000 + index } });
      for (const [index, id] of tagIds.entries()) await tx.tag.update({ where: { id }, data: { position: index + 1 } });
      await tx.auditEvent.create({ data: { actorUserId, action: "TAGS_REORDERED", entityType: "Tag", entityId: "tags", after: { tagIds } } });
      return tx.tag.findMany({ where: { teamId }, orderBy: { position: "asc" } });
    });
  }

  async delete(teamId: string, actorUserId: string, id: string) {
    const tag = await this.prisma.tag.findFirst({ where: { id, teamId }, include: { _count: { select: { posts: true, entries: true } } } });
    if (!tag) throw new NotFoundException("Tag not found");
    if (tag._count.posts || tag._count.entries) throw new ConflictException("Tag is in use; archive it instead");
    await this.prisma.tag.delete({ where: { id } });
    await this.prisma.auditEvent.create({ data: { actorUserId, action: "TAG_DELETED", entityType: "Tag", entityId: id, before: { name: tag.name } } });
  }

  async posts(teamId: string, tagId: string) {
    const tag = await this.prisma.tag.findFirst({ where: { id: tagId, teamId } });
    if (!tag) throw new NotFoundException("Tag not found");
    const posts = await this.prisma.tagPost.findMany({
      where: { tagId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { author: { select: { id: true, displayName: true } }, attachments: true },
    });
    return posts.map((post) => ({
      ...post,
      attachments: post.attachments.map((attachment) => ({
        ...attachment,
        byteSize: Number(attachment.byteSize),
        downloadUrl: `/api/attachments/${attachment.id}/download`,
      })),
    }));
  }

  /**
   * Fills in the images and files a post places in its text, once they are uploaded. Only the author may do
   * it, only within 15 minutes of posting, and only with attachments of that same post.
   */
  async completePost(teamId: string, tagId: string, postId: string, authorId: string, documentInput: unknown) {
    const post = await this.prisma.tagPost.findFirst({ where: { id: postId, tagId, tag: { teamId } }, include: { tag: { select: { status: true } } } });
    if (!post) throw new NotFoundException("Post not found");
    if (post.authorId !== authorId) throw new ForbiddenException("Only the author can finish a post");
    if (post.tag.status === "ARCHIVED") throw new ConflictException("Archived Tags are read-only");
    if (Date.now() - post.createdAt.getTime() > POST_COMPLETION_MINUTES * 60_000) throw new ConflictException("Posts can be finished only in the first 15 minutes");
    const editorDocument = validateEditorDocument(documentInput) as Prisma.InputJsonValue;
    const placed = attachmentIdsIn(editorDocument);
    if (placed.length && await this.prisma.attachment.count({ where: { id: { in: placed }, tagPostId: postId } }) !== placed.length) {
      throw new BadRequestException("An image or file in this post belongs to another post");
    }
    const plainText = extractPlainText(editorDocument);
    if (!plainText.trim()) throw new BadRequestException("A post cannot be empty");
    const updated = await this.prisma.tagPost.update({ where: { id: postId }, data: { editorDocument, plainText } });
    await this.prisma.auditEvent.create({ data: { actorUserId: authorId, action: "TAG_POST_COMPLETED", entityType: "TagPost", entityId: postId, after: { tagId, placedAttachments: placed.length } } });
    return updated;
  }

  async createPost(teamId: string, tagId: string, authorId: string, documentInput: unknown) {
    const tag = await this.prisma.tag.findFirst({ where: { id: tagId, teamId } });
    if (!tag) throw new NotFoundException("Tag not found");
    if (tag.status === "ARCHIVED") throw new ConflictException("Archived Tags are read-only");
    const editorDocument = validateEditorDocument(documentInput) as Prisma.InputJsonValue;
    // Files are uploaded to a post that already exists, so a new post cannot show any yet.
    if (attachmentIdsIn(editorDocument).length) throw new BadRequestException("Post first, then place attachments");
    const plainText = extractPlainText(editorDocument);
    const post = await this.prisma.tagPost.create({ data: { tagId, authorId, editorDocument, plainText }, include: { attachments: true } });
    await this.prisma.auditEvent.create({ data: { actorUserId: authorId, action: "TAG_POST_CREATED", entityType: "TagPost", entityId: post.id, after: { tagId, plainText } } });
    return post;
  }
}
