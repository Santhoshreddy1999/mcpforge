import { currentPrincipal, Principal } from "./auth.js";
import { clockValues, normalizeArgs } from "./jsonutil.js";
import { registry } from "./adapters/index.js";
import { Adapter } from "./adapters/base.js";

export interface CallPolicy {
  name: string;
  kind: string;
  scopes?: string[];
  authRequired?: boolean;
  timeoutSeconds: number;
  operation?: string;
  dependsOn?: string[];
}

export interface HandlerContext {
  principal: Principal;
  contextArgs(args: Record<string, unknown>): Record<string, unknown>;
  adapter<T extends Adapter>(id: string, cls: new (...a: any[]) => T): T;
  done(): void;
}

export async function guard(policy: CallPolicy): Promise<HandlerContext> {
  const principal = currentPrincipal();
  if (policy.authRequired !== false && !principal.authenticated) {
    throw new Error(`Authentication required for ${policy.kind} '${policy.name}'.`);
  }
  if (policy.scopes && policy.scopes.length > 0) {
    const missing = policy.scopes.filter(s => !principal.scopes.includes(s));
    if (missing.length > 0) throw new Error(`Missing scopes: ${missing.join(", ")}`);
  }
  return {
    principal,
    contextArgs(args: Record<string, unknown>): Record<string, unknown> {
      return { ...args, ...clockValues(), $principal: principal.subject };
    },
    adapter<T extends Adapter>(id: string, cls: new (...a: any[]) => T): T {
      const adapter = registry.get(id);
      if (!(adapter instanceof cls)) throw new Error(`Adapter '${id}' is not a ${cls.name}`);
      return adapter;
    },
    done() {},
  };
}
