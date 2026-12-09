/** Small, project-owned replacement for the Muse action-definition contract. */
import { z } from "zod";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";

export { z };
export type ActionContext = {
  db<T extends Record<string, unknown>>(): BunSQLiteDatabase<T>;
  invalidateQueries: () => void;
  inference: { complete: (input: string, options?: { schema?: z.ZodType }) => Promise<any> };
};
export type Ctx = ActionContext;

export type ActionDefinition<
  TRequest extends z.ZodType = z.ZodType,
  TResponse extends z.ZodType = z.ZodType,
> = {
  description: string;
  request: TRequest;
  response: TResponse;
  handler: (
    ctx: ActionContext,
    args: z.infer<TRequest>,
  ) => Promise<z.infer<TResponse>> | z.infer<TResponse>;
};

export function defineAction<
  TRequest extends z.ZodType,
  TResponse extends z.ZodType,
>(definition: ActionDefinition<TRequest, TResponse>): ActionDefinition<TRequest, TResponse> {
  return definition;
}

export type ActionsModule = Record<string, ActionDefinition<any, any>>;
