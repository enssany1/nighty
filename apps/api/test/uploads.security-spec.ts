import "reflect-metadata";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/database/prisma.service";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Image update" }] }] };

describe("attachment security (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storageRoot: string;
  let cookie: string;
  let csrf: string;
  let postId: string;
  let attachmentId: string;

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), "nighty-uploads-"));
    process.env.ATTACHMENTS_PATH = storageRoot;
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    prisma = app.get(PrismaService);
    const login = await request(app.getHttpServer()).post("/api/auth/login")
      .send({ username: "aisha", password: "NightyDemo!2026" }).expect(201);
    cookie = login.headers["set-cookie"]?.[0] as string;
    csrf = login.body.csrfToken;
    const tag = await prisma.tag.findFirstOrThrow({ where: { status: "ACTIVE" } });
    const post = await request(app.getHttpServer()).post(`/api/tags/${tag.id}/posts`)
      .set("Cookie", cookie).set("x-csrf-token", csrf).send({ editorDocument: doc }).expect(201);
    postId = post.body.id;
  });

  afterAll(async () => {
    if (postId) await prisma.tagPost.delete({ where: { id: postId } }).catch(() => undefined);
    if (app) await app.close();
    if (storageRoot) await rm(storageRoot, { recursive: true, force: true });
    delete process.env.ATTACHMENTS_PATH;
  });

  it("stores a pasted image inline with a random safe key and authenticated download", async () => {
    const response = await request(app.getHttpServer()).post("/api/attachments")
      .set("Cookie", cookie).set("x-csrf-token", csrf)
      .field("parentType", "tagPost").field("parentId", postId).field("disposition", "INLINE")
      .attach("file", png, { filename: "../../roster.png", contentType: "image/png" }).expect(201);
    attachmentId = response.body.id;
    expect(response.body.originalName).toBe("roster.png");
    const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } });
    expect(stored.storageKey).toMatch(/^[a-f0-9]{64}$/);
    expect(path.dirname(path.resolve(storageRoot, stored.storageKey))).toBe(path.resolve(storageRoot));
    expect(await readFile(path.resolve(storageRoot, stored.storageKey))).toEqual(png);
    await request(app.getHttpServer()).get(`/api/attachments/${attachmentId}/download`).expect(401);
    await request(app.getHttpServer()).get(`/api/attachments/${attachmentId}/download`).set("Cookie", cookie).expect(200);
  });

  it("rejects MIME mismatch, non-image inline content, and oversized files without metadata", async () => {
    await request(app.getHttpServer()).post("/api/attachments")
      .set("Cookie", cookie).set("x-csrf-token", csrf)
      .field("parentType", "tagPost").field("parentId", postId).field("disposition", "INLINE")
      .attach("file", png, { filename: "wrong.jpg", contentType: "image/jpeg" }).expect(400);
    await request(app.getHttpServer()).post("/api/attachments")
      .set("Cookie", cookie).set("x-csrf-token", csrf)
      .field("parentType", "tagPost").field("parentId", postId).field("disposition", "INLINE")
      .attach("file", Buffer.from("plain text"), { filename: "note.txt", contentType: "text/plain" }).expect(400);
    await request(app.getHttpServer()).post("/api/attachments")
      .set("Cookie", cookie).set("x-csrf-token", csrf)
      .field("parentType", "tagPost").field("parentId", postId).field("disposition", "ATTACHMENT")
      .attach("file", Buffer.alloc(10 * 1024 * 1024 + 1, 1), { filename: "large.bin", contentType: "application/octet-stream" }).expect(413);
  });

  it("places an entry's own image in its text, but never another entry's", async () => {
    const active = await prisma.shiftInstance.findFirstOrThrow({ where: { status: "ACTIVE" } });
    const write = (url: string, method: "post" | "patch", editorDocument: unknown) => request(app.getHttpServer())[method](url).set("Cookie", cookie).set("x-csrf-token", csrf).send({ type: "UPDATE", editorDocument, plainText: "entry text" });
    const plain = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    const placed = (text: string, id: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }, { type: "attachment", attrs: { id, kind: "image", name: "screen.png" } }] }] });
    const first = (await write(`/api/shift-instances/${active.id}/entries`, "post", plain("ATM screen")).expect(201)).body.id as string;
    const second = (await write(`/api/shift-instances/${active.id}/entries`, "post", plain("Other entry")).expect(201)).body.id as string;
    try {
      const uploaded = await request(app.getHttpServer()).post("/api/attachments").set("Cookie", cookie).set("x-csrf-token", csrf)
        .field("parentType", "entry").field("parentId", first).field("disposition", "INLINE")
        .attach("file", png, { filename: "screen.png", contentType: "image/png" }).expect(201);
      const saved = await write(`/api/entries/${first}`, "patch", placed("ATM screen ", uploaded.body.id)).expect(200);
      expect(saved.body.editorDocument.content[0].content[1]).toEqual({ type: "attachment", attrs: { id: uploaded.body.id, kind: "image", name: "screen.png" } });
      expect((await write(`/api/entries/${second}`, "patch", placed("Borrowed ", uploaded.body.id)).expect(400)).body.message).toMatch(/belongs to another entry/);
      expect((await write(`/api/shift-instances/${active.id}/entries`, "post", placed("New ", uploaded.body.id)).expect(400)).body.message).toMatch(/Save the entry before/);
    } finally {
      await prisma.entry.deleteMany({ where: { id: { in: [first, second] } } });
    }
  });

  it("lets a post's author place its own images in the text right after posting, and no one else", async () => {
    const tag = await prisma.tag.findFirstOrThrow({ where: { status: "ACTIVE" } });
    const placed = (text: string, id: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }, { type: "attachment", attrs: { id, kind: "image", name: "board.png" } }, { type: "text", text: " end" }] }] });
    const create = (body: unknown) => request(app.getHttpServer()).post(`/api/tags/${tag.id}/posts`).set("Cookie", cookie).set("x-csrf-token", csrf).send({ editorDocument: body });
    const finish = (postIdValue: string, body: unknown, as = { cookie, csrf }) => request(app.getHttpServer()).patch(`/api/tags/${tag.id}/posts/${postIdValue}`).set("Cookie", as.cookie).set("x-csrf-token", as.csrf).send({ editorDocument: body });
    const first = (await create({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Whiteboard board.png end" }] }] }).expect(201)).body.id as string;
    const other = (await create(doc).expect(201)).body.id as string;
    try {
      const image = await request(app.getHttpServer()).post("/api/attachments").set("Cookie", cookie).set("x-csrf-token", csrf)
        .field("parentType", "tagPost").field("parentId", first).field("disposition", "INLINE")
        .attach("file", png, { filename: "board.png", contentType: "image/png" }).expect(201);
      expect((await create(placed("New ", image.body.id)).expect(400)).body.message).toMatch(/Post first/);
      expect((await finish(other, placed("Borrowed ", image.body.id)).expect(400)).body.message).toMatch(/belongs to another post/);
      const marcus = await request(app.getHttpServer()).post("/api/auth/login").send({ username: "marcus", password: "NightyDemo!2026" }).expect(201);
      await finish(first, placed("Taken over ", image.body.id), { cookie: marcus.headers["set-cookie"]?.[0] as string, csrf: marcus.body.csrfToken }).expect(403);
      const done = await finish(first, placed("Whiteboard ", image.body.id)).expect(200);
      expect(done.body.plainText).toBe("Whiteboard  board.png  end");
      const listed = await request(app.getHttpServer()).get(`/api/tags/${tag.id}/posts`).set("Cookie", cookie).expect(200);
      expect(listed.body.find((post: { id: string }) => post.id === first).editorDocument.content[0].content[1].attrs).toEqual({ id: image.body.id, kind: "image", name: "board.png" });
      await prisma.tagPost.update({ where: { id: first }, data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
      expect((await finish(first, placed("Too late ", image.body.id)).expect(409)).body.message).toMatch(/first 15 minutes/);
      await finish("not-a-uuid", doc).expect(400);
    } finally {
      await prisma.tagPost.deleteMany({ where: { id: { in: [first, other] } } });
    }
  });
});
