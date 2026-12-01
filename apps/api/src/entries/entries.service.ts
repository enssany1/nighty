import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, type UserRole } from "../generated/prisma/client";
import { PrismaService } from "../database/prisma.service";
import type { CreateEntryRequestDto, TodoItemDto } from "../common/dto/contracts";
import { extractPlainText, attachmentIdsIn, validateEditorDocument } from "../common/editor-document";

export function normalizeTodoItems(items: TodoItemDto[] | undefined) {
  const normalized = (items ?? [])
    .map((item) => ({ text: item.text.trim(), completed: item.completed ?? false }))
    .filter((item) => item.text.length > 0)
    .map((item, index) => ({ ...item, position: index + 1 }));
  if (normalized.length === 0) throw new BadRequestException("A To-do list requires at least one item");
  return normalized;
}

/** Autosaves by the same person within this window count as one continuous edit. */
export const AUTOSAVE_WINDOW_MS = 2 * 60_000;

const entryInclude = { todoItems: { orderBy: { position: "asc" as const } }, author: { select: { id: true, displayName: true } } } as const;

async function assertWritable(tx: Prisma.TransactionClient, teamId: string, shiftInstanceId: string, userId: string, role: UserRole) {
  const shift = await tx.shiftInstance.findFirst({ where: { id: shiftInstanceId, operationalDay: { teamId } }, include: { assignmentSnapshots: true } });
  if (!shift) throw new NotFoundException("Shift instance not found");
  const assigned = shift.assignmentSnapshots.some((assignment) => assignment.userId === userId);
  if (shift.status !== "ACTIVE" || (role !== "ADMIN" && !assigned)) {
    throw new ForbiddenException("This shift is read-only");
  }
  return shift;
}

function normalizedPayload(input: CreateEntryRequestDto) {
  const editorDocument = validateEditorDocument(input.editorDocument) as Prisma.InputJsonValue;
  if (input.type === "TODO") {
    const todoItems = normalizeTodoItems(input.todoItems);
    return { editorDocument, plainText: todoItems.map((item) => item.text).join("\n"), todoItems, followStatus: null };
  }
  const plainText = extractPlainText(editorDocument);
  if (!plainText) throw new BadRequestException(`${input.type === "FOLLOW" ? "Follow" : "Update"} text cannot be blank`);
  return { editorDocument, plainText, todoItems: [], followStatus: input.type === "FOLLOW" ? "OPEN" as const : null };
}

@Injectable()
export class EntriesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(teamId: string, shiftInstanceId: string, userId: string, role: UserRole, input: CreateEntryRequestDto) {
    const payload = normalizedPayload(input);
    // Files are uploaded to an entry that already exists, so a new entry cannot show any yet.
    if (attachmentIdsIn(payload.editorDocument).length) throw new BadRequestException("Save the entry before placing attachments in it");
    return this.prisma.$transaction(async (tx) => {
      await assertWritable(tx, teamId, shiftInstanceId, userId, role);
      const tagIds = [...new Set(input.tagIds ?? [])];
      if (tagIds.length && await tx.tag.count({ where: { id: { in: tagIds }, teamId } }) !== tagIds.length) throw new BadRequestException("Unknown Tag");
      const entry = await tx.entry.create({
        data: {
          shiftInstanceId, authorId: userId, type: input.type, editorDocument: payload.editorDocument,
          plainText: payload.plainText, followStatus: payload.followStatus,
          ...(payload.todoItems.length ? { todoItems: { create: payload.todoItems } } : {}),
          ...(tagIds.length ? { tags: { create: tagIds.map((tagId) => ({ tagId })) } } : {}),
        },
        include: entryInclude,
      });
      await tx.auditEvent.create({ data: { actorUserId: userId, action: "ENTRY_CREATED", entityType: "Entry", entityId: entry.id, after: { type: entry.type, plainText: entry.plainText } } });
      return entry;
    });
  }

  async edit(teamId: string, entryId: string, userId: string, role: UserRole, input: CreateEntryRequestDto) {
    const payload = normalizedPayload(input);
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.entry.findFirst({ where: { id: entryId, shiftInstance: { operationalDay: { teamId } } }, include: { todoItems: true } });
      if (!current) throw new NotFoundException("Entry not found");
      await assertWritable(tx, teamId, current.shiftInstanceId, userId, role);
      const placed = attachmentIdsIn(payload.editorDocument);
      if (placed.length && await tx.attachment.count({ where: { id: { in: placed }, entryId } }) !== placed.length) {
        throw new BadRequestException("An image or file in this entry belongs to another entry");
      }
      const latest = await tx.entryRevision.findFirst({ where: { entryId }, orderBy: { revisionNumber: "desc" }, select: { revisionNumber: true, editedById: true } });
      const lastWriterId = latest?.editedById ?? current.authorId;
      const continuing = input.autosave === true && lastWriterId === userId && Date.now() - current.updatedAt.getTime() < AUTOSAVE_WINDOW_MS;
      if (!continuing) {
        await tx.entryRevision.create({ data: {
          entryId, revisionNumber: (latest?.revisionNumber ?? 0) + 1,
          editorDocument: current.editorDocument as Prisma.InputJsonValue, plainText: current.plainText, editedById: userId,
        } });
      }
      await tx.todoItem.deleteMany({ where: { entryId } });
      const updated = await tx.entry.update({
        where: { id: entryId },
        data: {
          type: input.type, editorDocument: payload.editorDocument, plainText: payload.plainText,
          followStatus: payload.followStatus,
          ...(payload.todoItems.length ? { todoItems: { create: payload.todoItems } } : {}),
        },
        include: entryInclude,
      });
      if (!continuing) await tx.auditEvent.create({ data: { actorUserId: userId, action: "ENTRY_EDITED", entityType: "Entry", entityId: entryId, before: { type: current.type, plainText: current.plainText }, after: { type: updated.type, plainText: updated.plainText } } });
      return updated;
    });
  }

  async history(teamId: string, entryId: string) {
    const entry = await this.prisma.entry.findFirst({ where: { id: entryId, shiftInstance: { operationalDay: { teamId } } }, select: { id: true } });
    if (!entry) throw new NotFoundException("Entry not found");
    return this.prisma.entryRevision.findMany({ where: { entryId }, orderBy: { revisionNumber: "desc" } });
  }

  async toggleTodo(teamId: string, todoItemId: string, userId: string, role: UserRole, completed: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.todoItem.findFirst({ where: { id: todoItemId, entry: { shiftInstance: { operationalDay: { teamId } } } }, include: { entry: true } });
      if (!item) throw new NotFoundException("To-do item not found");
      await assertWritable(tx, teamId, item.entry.shiftInstanceId, userId, role);
      const updated = await tx.todoItem.update({ where: { id: todoItemId }, data: { completed } });
      await tx.auditEvent.create({ data: { actorUserId: userId, action: "TODO_TOGGLED", entityType: "TodoItem", entityId: todoItemId, before: { completed: item.completed }, after: { completed } } });
      return updated;
    });
  }
}
