# @vuagent/envoy

## 0.24.0

### Patch Changes

- Updated dependencies [3105d5d]
  - @vuagent/server@0.24.0

## 0.23.1

### Patch Changes

- Updated dependencies [263cb32]
  - @vuagent/server@0.23.1

## 0.23.0

### Minor Changes

- 1efa067: **envoy 子进程：续跑、工具面白名单、管道契约强化**
  
  - `resumeOf`：换 `llm.profileId` 引用原 missionId，复用子会话最新 checkpoint 断点继续执行（已完成工作不重做）；工作区不一致/无 checkpoint/缺 workspacePath 快照 → fail-closed 拒绝；
  - 工具面白名单起步：技能/MCP 缺省关闭（envelope.tools 显式 opt-in），编排工具不注册（嵌套派发结构性禁止）；
  - 管道契约：出站事件统一 pv 协议 stamp；消费裁决行后回 `action_ack` 回执（送达闭环，消除「父已放行、子静默等待」盲区）；
  - cli：`envoy run` 强制透传 process.stdin——漏传即裁决回写通道断，「父已放行、子静默等待」挂死（用户实测缺陷，附回归测试）。

### Patch Changes

- Updated dependencies [1efa067]
  - @vuagent/server@0.23.0
