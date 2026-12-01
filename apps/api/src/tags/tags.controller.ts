import { ParseUUIDPipe, Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Req } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { CreateTagPostRequestDto, ReorderTagsRequestDto, SaveTagRequestDto, UpdateTagRequestDto } from "../common/dto/contracts";
import { TeamAdmin } from "../common/decorators/roles.decorator";
import { teamId } from "../common/tenancy";
import { TagsService } from "./tags.service";

@ApiTags("tags")
@ApiCookieAuth("nighty_session")
@Controller("tags")
export class TagsController {
  constructor(@Inject(TagsService) private readonly tags: TagsService) {}

  @Get()
  list(@Req() request: Request) { return this.tags.list(teamId(request)); }

  @TeamAdmin()
  @Post()
  create(@Req() request: Request, @Body() body: SaveTagRequestDto) { return this.tags.create(teamId(request), request.auth!.user.id, body.name); }

  @TeamAdmin()
  @Patch(":id")
  update(@Req() request: Request, @Param("id") id: string, @Body() body: UpdateTagRequestDto) {
    return this.tags.update(teamId(request), request.auth!.user.id, id, body);
  }

  @TeamAdmin()
  @Post("reorder")
  reorder(@Req() request: Request, @Body() body: ReorderTagsRequestDto) { return this.tags.reorder(teamId(request), request.auth!.user.id, body.tagIds); }

  @TeamAdmin()
  @Delete(":id")
  @HttpCode(204)
  delete(@Req() request: Request, @Param("id") id: string) { return this.tags.delete(teamId(request), request.auth!.user.id, id); }

  @Get(":id/posts")
  posts(@Req() request: Request, @Param("id") id: string) { return this.tags.posts(teamId(request), id); }

  @Patch(":id/posts/:postId")
  completePost(@Req() request: Request, @Param("id") id: string, @Param("postId", ParseUUIDPipe) postId: string, @Body() body: CreateTagPostRequestDto) {
    return this.tags.completePost(teamId(request), id, postId, request.auth!.user.id, body.editorDocument);
  }

  @Post(":id/posts")
  createPost(@Req() request: Request, @Param("id") id: string, @Body() body: CreateTagPostRequestDto) {
    return this.tags.createPost(teamId(request), id, request.auth!.user.id, body.editorDocument);
  }
}
