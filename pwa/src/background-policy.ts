import { isRuntimeConfigCurrent, enabledLlmEndpoints, runtimeStorage, type BackgroundPurpose, type PwaRuntimeConfig } from "./config.ts";
import { casWriteObject } from "./vault.ts";

const groupPurposes = new Set<BackgroundPurpose>(["group_director", "group_summary", "social_evolution"]);

export function backgroundEndpoints(config: PwaRuntimeConfig, purpose: BackgroundPurpose) {
  const policy = config.backgroundPolicy;
  if (policy?.enabled !== true || !(policy.maxDailyCalls > 0)) return [];
  if (groupPurposes.has(purpose) && policy.allowGroupContext !== true) return [];
  const ids = policy.allowedEndpointIds?.[purpose];
  if (!Array.isArray(ids)) return [];
  const endpoints = enabledLlmEndpoints(config);
  return endpoints.filter((ep) => ids.includes(ep.id) && endpoints.filter((other) => other.id === ep.id).length === 1);
}

// Reserve before every outbound attempt, including retries. Standalone callers
// without a Worker binding have a per-config budget; R2 runtimes share a UTC day.
const localUsage = new WeakMap<PwaRuntimeConfig, { day: string; count: number }>();
export class BackgroundPolicyError extends Error {}

export async function reserveBackgroundCall(config: PwaRuntimeConfig, purpose: BackgroundPurpose, id: string) {
  try {
    await reserve(config, purpose, id);
  } catch (err) {
    if (err instanceof BackgroundPolicyError) throw err;
    throw new BackgroundPolicyError("无法核验后台调用额度，已暂停执行");
  }
}

async function reserve(config: PwaRuntimeConfig, purpose: BackgroundPurpose, id: string) {
  if (!backgroundEndpoints(config, purpose).some((ep) => ep.id === id)) throw new BackgroundPolicyError("后台用途未授权");
  const limit = config.backgroundPolicy!.maxDailyCalls;
  const day = new Date().toISOString().slice(0, 10);
  const storage = runtimeStorage.get(config);
  const increment = (count: number) => {
    if (!Number.isSafeInteger(count) || count < 0 || count >= limit) throw new BackgroundPolicyError("后台调用已达每日上限");
    return count + 1;
  };
  if (!storage) {
    const previous = localUsage.get(config);
    localUsage.set(config, { day, count: increment(previous?.day === day ? previous.count : 0) });
    return;
  }
  if (!await isRuntimeConfigCurrent(config)) throw new BackgroundPolicyError("运行时授权已变化，暂停后台调用");
  await casWriteObject(storage.bucket, storage.prefix + "/pwa/background-calls/" + day + ".json", (text) => {
    const count = increment(text === null ? 0 : JSON.parse(text).count);
    return { body: JSON.stringify({ count }), result: count };
  }, { contentType: "application/json" });
}
