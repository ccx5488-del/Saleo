/** Small, project-owned replacement for the Muse action-definition contract. */
import { z } from "zod";

export { z };
export type ActionContext = {
  db: <T>() => any;
  invalidateQueries: () => void;
  inference: { complete: (input: any) => Promise<any> };
};
export type Ctx = ActionContext;
export type ActionDefinition = {
  description: string;
  request: z.ZodType;
  response: z.ZodType;
  handler: (ctx: ActionContext, args: any) => Promise<any> | any;
};
export function defineAction<T extends ActionDefinition>(definition: T): T {
  return definition;
}
export type ActionsModule = Record<string, ActionDefinition>;
