/**
 * 单一消费者 owner 锁（im-channel-reliability-plan.md 契约 1）：
 *
 * 同一飞书应用凭据（appId）在任一时刻只允许一个实例消费事件——飞书服务端在
 * 多条 WS 长连接并存时随机路由事件，唯一性必须由客户端自证。
 *
 * 锁文件放 **全局共享目录**（~/.vuagent/channel-locks/<platform>-<appId>.json），
 * 而不是各自的 channels.json：dev 栈与 CLI 的 channels 文件路径不同（实例隔离），
 * 冲突检测恰恰需要跨文件可见这一份事实。
 *
 * 语义：
 * - acquire：存在他人未过期锁（心跳 90s 内且 pid 存活）→ 拒绝并返回冲突方；
 *   否则写入自己的锁；
 * - 心跳：每 30s 刷新 heartbeatAt；锁被他人接管（instanceId 不再是自己）则不再
 *   写入，避免双方互相踩踏；
 * - release：仅删除自己的锁（正常 stop / 优雅退出时调用）；
 * - 崩溃残留：心跳过期（90s）或 pid 已死 → 后来者可接管。
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

/** 锁有效期：3 个心跳周期内无心跳即视为持有者失联 */
export const OWNER_LOCK_TTL_MS = 90_000;
/** 心跳间隔 */
export const OWNER_HEARTBEAT_MS = 30_000;

export const DEFAULT_LOCKS_DIR = join(homedir(), ".vuagent", "channel-locks");

/** 锁持有者身份（落盘 JSON 的形状） */
export interface ChannelOwner {
  instanceId: string;
  pid: number;
  apiBaseUrl: string;
  channelsFile: string;
  heartbeatAt: number;
}

/** 平台 + appId → 锁文件路径（同一凭据同一把锁，跨实例可见） */
export function channelLockFile(locksDir: string, platform: string, appId: string): string {
  return join(locksDir, `${platform}-${appId}.json`);
}

export function readOwnerLock(file: string): ChannelOwner | null {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as ChannelOwner;
    if (typeof v?.instanceId === "string" && typeof v?.pid === "number") return v;
    return null;
  } catch {
    return null;
  }
}

/** pid 存活探测（signal 0 不实际发送）；自身 pid 恒活 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 锁是否仍有效：心跳未过期且持有进程存活 */
export function ownerLockUsable(owner: ChannelOwner, now: number): boolean {
  return now - owner.heartbeatAt < OWNER_LOCK_TTL_MS && isProcessAlive(owner.pid);
}

export interface AcquireResult {
  acquired: boolean;
  conflict: ChannelOwner | null;
}

/** 抢锁：他人有效锁 → acquired:false + conflict；否则写入/刷新自己的锁 */
export function acquireOwnerLock(
  file: string,
  owner: ChannelOwner,
  opts?: { now?: number },
): AcquireResult {
  const now = opts?.now ?? Date.now();
  const existing = readOwnerLock(file);
  if (
    existing &&
    existing.instanceId !== owner.instanceId &&
    ownerLockUsable(existing, now)
  ) {
    return { acquired: false, conflict: existing };
  }
  writeOwnerLock(file, { ...owner, heartbeatAt: now });
  return { acquired: true, conflict: null };
}

/** 心跳：锁仍属于自己才刷新（被接管后不回踩） */
export function heartbeatOwnerLock(file: string, instanceId: string): void {
  const existing = readOwnerLock(file);
  if (!existing || existing.instanceId !== instanceId) return;
  writeOwnerLock(file, { ...existing, heartbeatAt: Date.now() });
}

/** 释放：仅删除自己的锁 */
export function releaseOwnerLock(file: string, instanceId: string): void {
  const existing = readOwnerLock(file);
  if (!existing || existing.instanceId !== instanceId) return;
  try {
    rmSync(file, { force: true });
  } catch {
    // 并发释放/残留删除失败不致命——90s 心跳过期后自来者接管
  }
}

function writeOwnerLock(file: string, owner: ChannelOwner): void {
  mkdirSync(dirname(file), { recursive: true });
  // 原子落盘（M3 残余风险收口）：先写临时文件再 rename——两个实例同时冷启动
  // 时 read-then-write 仍非原子（最后写者胜），但单次写不再可能出现「读到半个
  // JSON」的中间态。完全互斥需文件锁（flock），对本地单管理员场景过度，此处
  // 以「rename 原子性 + 心跳 TTL + pid 探活」三层兜底，残余风险已在注释声明。
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(owner, null, 2));
    renameSync(tmp, file);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // 清理失败不致命
    }
    throw err;
  }
}
