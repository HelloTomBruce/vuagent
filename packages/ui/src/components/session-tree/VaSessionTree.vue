<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { Archive, ArchiveRestore, Check, ChevronDown, ChevronRight, FolderClosed, Pen, Pin, PinOff, Plus, Search, Trash2, X } from "@lucide/vue";
import type { SessionTreeEvents, SessionTreeProps, TreeSession } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<SessionTreeProps>(), {
  disabled: false,
  workspaceCreateMode: "input",
  newSession: false,
  searchable: false,
  collapsible: false,
  confirmMode: "inline",
  hoverOps: false,
});

const emit = defineEmits<SessionTreeEvents>();

/* 工作区分组折叠（collapsible 模式）——默认态与自动展开：
   - 首次出现的组按「当时是否有会话」定默认态：有会话展开，空组收起；
   - 空组获得首个会话（组头「＋」新建等）时自动展开一次，避免建完看不到；
   - 初始化过的组不再被 props 更新强制展开——手动折叠在列表刷新后保持 */
const expandedWs = reactive(new Set<string>());
const wsSessionCount = (wsId: string) => props.sessions.filter((s) => (s.workspaceId ?? "") === wsId).length;
watch(
  // 快照「id:会话数」：比单独 watch id 多捕捉空组 0→N 的首会话到达（ids 无逗号/冒号，与既有 join 约定一致）
  () => props.workspaces.map((w) => `${w.id}:${wsSessionCount(w.id)}`).join(","),
  (snap, prev) => {
    if (!props.collapsible) return;
    const prevCounts = new Map<string, number>();
    if (prev) {
      for (const item of prev.split(",")) {
        const [id, count] = item.split(":");
        if (id) prevCounts.set(id, Number(count));
      }
    }
    for (const item of snap.split(",")) {
      const [id, countStr] = item.split(":");
      if (!id) continue;
      const count = Number(countStr);
      const before = prevCounts.get(id);
      if (before === undefined ? count > 0 : before === 0 && count > 0) expandedWs.add(id);
    }
  },
  { immediate: true }
);
/* collapsible 运行时 false→true：快照 watch 不感知 prop 翻转，缺此补初始化会整树保持收起 */
watch(
  () => props.collapsible,
  (on) => {
    if (!on) return;
    for (const w of props.workspaces) if (wsSessionCount(w.id) > 0) expandedWs.add(w.id);
  }
);
function toggleWs(id: string) {
  if (expandedWs.has(id)) expandedWs.delete(id);
  else expandedWs.add(id);
}
const wsOpen = (id: string) => !props.collapsible || expandedWs.has(id);

/* 顶部常驻「＋ 新建会话」：目标 = 当前工作区（G7） */
function onNewSession() {
  if (props.disabled || !props.currentWorkspaceId) return;
  emit("createSession", props.currentWorkspaceId);
}

/* 会话搜索（G9）：组件内按标题过滤，隐藏无匹配分组 */
const keyword = ref("");
const matched = (s: TreeSession) => !keyword.value.trim() || (s.title || t("conversationHeader.untitled")).toLowerCase().includes(keyword.value.trim().toLowerCase());
const searching = computed(() => keyword.value.trim().length > 0);

/* 新建工作区：input=行内输入框（Enter 创建 / Esc 取消）；picker=「＋」直接触发 createWorkspacePick */
const creatingWs = ref(false);
const wsDraft = ref("");
function startCreateWs() {
  if (props.disabled) return;
  if (props.workspaceCreateMode === "picker") {
    emit("createWorkspacePick");
    return;
  }
  creatingWs.value = true;
  wsDraft.value = "";
}
function commitCreateWs() {
  const name = wsDraft.value.trim();
  if (name) emit("createWorkspace", name);
  creatingWs.value = false;
}
function cancelCreateWs() {
  creatingWs.value = false;
}

/* 行内重命名 */
const editingId = ref<string | null>(null);
const draft = ref("");
function startRename(s: TreeSession) {
  if (props.disabled) return;
  editingId.value = s.id;
  draft.value = s.title || t("conversationHeader.untitled");
}
function commitRename() {
  if (editingId.value) {
    const t = draft.value.trim();
    const prev = [...props.sessions, ...props.archived].find((x) => x.id === editingId.value)?.title ?? "";
    if (t && t !== prev) emit("rename", editingId.value, t);
  }
  editingId.value = null;
}
function cancelRename() {
  editingId.value = null;
}

/* 删除二次确认（3s 内再次点击才生效）：会话与工作区分开记，避免 id 撞车。
   confirmMode="none"（宿主自行路由到 vaConfirm 等模态确认）时跳过行内确认直接发事件 */
const confirmId = ref<string | null>(null);
let confirmTimer: number | undefined;
function armConfirm(current: string | null, set: (v: string | null) => void, id: string, fire: () => void) {
  if (props.confirmMode === "none") {
    fire();
    return;
  }
  if (current === id) {
    fire();
    set(null);
  } else {
    set(id);
    window.clearTimeout(confirmTimer);
    confirmTimer = window.setTimeout(() => set(null), 3000);
  }
}
function askRemove(id: string) {
  if (props.disabled) return;
  armConfirm(confirmId.value, (v) => (confirmId.value = v), id, () => emit("remove", id));
}

/* 删除工作区（其下会话回到未分组，由宿主决定提示） */
const confirmWsId = ref<string | null>(null);
function askRemoveWorkspace(id: string) {
  if (props.disabled) return;
  armConfirm(confirmWsId.value, (v) => (confirmWsId.value = v), id, () => emit("removeWorkspace", id));
}

/* 平铺分区：工作区只是分组标题（无折叠无缩进），会话一列排开；搜索时过滤 */
const groups = computed(() => {
  const all = props.workspaces.map((w) => ({
    workspace: w,
    sessions: props.sessions.filter((s) => (s.workspaceId ?? "") === w.id && matched(s)),
  }));
  // 搜索态隐藏无匹配会话的工作区分组（组头不再展示「组内无匹配」占位）；
  // 非搜索态保留全部组——组头承载建会话/删工作区等入口
  return searching.value ? all.filter((g) => g.sessions.length > 0) : all;
});

const orphans = computed(() => props.sessions.filter((s) => !knownWorkspace(s) && matched(s)));
function knownWorkspace(s: TreeSession): boolean {
  return props.workspaces.some((w) => w.id === (s.workspaceId ?? ""));
}

/* 已归档分区折叠态 */
const archivedOpen = ref(false);

const titleOf = (s: TreeSession) => s.title || t("conversationHeader.untitled");
function fmtTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return t("sessionTree.justNow");
  if (diff < 3_600_000) return t("sessionTree.minutesAgo", { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t("sessionTree.hoursAgo", { count: Math.floor(diff / 3_600_000) });
  if (diff < 7 * 86_400_000) return t("sessionTree.daysAgo", { count: Math.floor(diff / 86_400_000) });
  return new Date(ts).toLocaleDateString("zh-CN");
}

function pickSession(s: TreeSession) {
  if (props.disabled) return;
  if (s.id !== props.currentSessionId) emit("selectSession", s.id);
}
function onCreate(wId: string) {
  if (props.disabled) return;
  emit("createSession", wId);
}
</script>

<template>
  <div class="va-stree" :data-hover-ops="props.hoverOps || undefined">
    <!-- 常驻新建会话（G7）：目标 = 当前工作区 -->
    <button
      v-if="props.newSession"
      class="va-stree__new-session"
      type="button"
      :disabled="props.disabled || !props.currentWorkspaceId"
      :title="props.currentWorkspaceId ? t('sessionTree.newSessionIn', { name: props.workspaces.find((w) => w.id === props.currentWorkspaceId)?.name ?? '' }) : t('sessionTree.pickWorkspaceFirst')"
      @click="onNewSession"
    ><Plus :size="15" aria-hidden="true" />{{ t("sessionTree.newSession") }}</button>

    <Transition name="va-stree-pop">
      <div v-if="creatingWs" class="va-stree__ws-create">
      <input
        v-model="wsDraft"
        class="va-stree__input"
        type="text"
        :placeholder="t('sessionTree.workspacePathPlaceholder')"
        maxlength="60"
        @keydown.enter.prevent="commitCreateWs"
        @keydown.escape.prevent="cancelCreateWs"
      />
      <button class="va-stree__op" type="button" :aria-label="t('sessionTree.confirmCreate')" @click="commitCreateWs"><Check :size="14" /></button>
      <button class="va-stree__op" type="button" :aria-label="t('sessionTree.cancel')" @click="cancelCreateWs"><X :size="14" /></button>
    </div>
    </Transition>
    <button
      v-if="!creatingWs"
      class="va-stree__new"
      type="button"
      :disabled="props.disabled"
      @click="startCreateWs"
    ><Plus :size="15" aria-hidden="true" />{{ t("sessionTree.newWorkspace") }}</button>

    <!-- 会话搜索（G9） -->
    <label v-if="props.searchable" class="va-stree__search">
      <Search :size="13" aria-hidden="true" />
      <input v-model="keyword" type="text" :placeholder="t('sessionTree.search')" :aria-label="t('sessionTree.search')" />
    </label>

    <!-- 列表滚动区（flex:1）：工具条（新建会话/新建工作区/搜索）固定不动，
         内容过多时仅此区域上下滚动 -->
    <div class="va-stree__scroll">
    <section
      v-for="g in groups"
      :key="g.workspace.id"
      class="va-stree__group"
      :data-current="g.workspace.id === props.currentWorkspaceId || undefined"
    >
      <div class="va-stree__head">
        <button
          v-if="props.collapsible"
          class="va-stree__toggle"
          type="button"
          :aria-label="wsOpen(g.workspace.id) ? t('sessionTree.collapseSessions', { name: g.workspace.name }) : t('sessionTree.expandSessions', { name: g.workspace.name })"
          @click.stop="toggleWs(g.workspace.id)"
        >
          <ChevronDown v-if="wsOpen(g.workspace.id)" :size="13" aria-hidden="true" />
          <ChevronRight v-else :size="13" aria-hidden="true" />
        </button>
        <span class="va-stree__ws" :title="g.workspace.description || g.workspace.name">
          <span class="va-stree__ws-icon" aria-hidden="true"><FolderClosed :size="14" /></span>
          <span class="va-stree__ws-name">{{ g.workspace.name }}</span>
          <span class="va-stree__count">{{ g.sessions.length }}</span>
          <span v-if="g.workspace.id === props.currentWorkspaceId" class="va-stree__tag">{{ t("sessionTree.current") }}</span>
        </span>
        <button class="va-stree__op" type="button" :aria-label="t('sessionTree.newSessionHere')" :disabled="props.disabled" @click.stop="onCreate(g.workspace.id)"><Plus :size="14" /></button>
        <button
          class="va-stree__op"
          type="button"
          :data-danger="confirmWsId === g.workspace.id || undefined"
          :aria-label="confirmWsId === g.workspace.id ? t('sessionTree.confirmRemoveWorkspace') : t('sessionTree.removeWorkspace')"
          :disabled="props.disabled"
          @click.stop="askRemoveWorkspace(g.workspace.id)"
        ><span v-if="confirmWsId === g.workspace.id" class="va-stree__confirm">{{ t("sessionTree.confirmPrompt") }}</span><Trash2 v-else :size="13" /></button>
      </div>

      <Transition name="va-stree-fold">
        <div v-if="wsOpen(g.workspace.id)" class="va-stree__list">
          <div class="va-stree__list-clip">
        <div
          v-for="s in g.sessions"
          :key="s.id"
          class="va-stree__session"
          :data-active="s.id === props.currentSessionId || undefined"
        >
          <template v-if="editingId === s.id">
            <input
              v-model="draft"
              class="va-stree__input"
              type="text"
              @keydown.enter.prevent="commitRename"
              @keydown.escape.prevent="cancelRename"
            />
            <button class="va-stree__op" type="button" :aria-label="t('conversationHeader.confirmRename')" @click="commitRename"><Check :size="14" /></button>
            <button class="va-stree__op" type="button" :aria-label="t('sessionTree.cancel')" @click="cancelRename"><X :size="14" /></button>
          </template>
          <template v-else>
            <button class="va-stree__session-main" type="button" :title="titleOf(s)" @click="pickSession(s)">
              <span v-if="s.waitingApproval" class="va-stree__dot va-stree__dot--warn" aria-hidden="true" />
              <span v-else-if="s.running" class="va-stree__dot va-stree__dot--run" aria-hidden="true" />
              <Pin v-else-if="s.pinned" class="va-stree__pin" :size="11" aria-hidden="true" />
              <span class="va-stree__session-title">{{ titleOf(s) }}</span>
              <span v-if="s.waitingApproval" class="va-stree__warn-tag">{{ t("sessionTree.pendingApproval") }}</span>
              <span v-if="s.envoyAlive" class="va-stree__envoy-tag"><span class="va-stree__envoy-dot" aria-hidden="true" />{{ t("sessionTree.envoyAlive") }}</span>
              <span class="va-stree__time">{{ fmtTime(s.updatedAt) }}</span>
            </button>
            <button class="va-stree__op" type="button" :aria-label="s.pinned ? t('sessionTree.unpin') : t('sessionTree.pin')" :disabled="props.disabled" @click.stop="emit('togglePin', s.id)">
              <PinOff v-if="s.pinned" :size="13" /><Pin v-else :size="13" />
            </button>
            <button class="va-stree__op" type="button" :aria-label="t('sessionTree.rename')" :disabled="props.disabled" @click.stop="startRename(s)"><Pen :size="13" /></button>
            <button class="va-stree__op" type="button" :aria-label="t('sessionTree.archive')" :disabled="props.disabled" @click.stop="emit('archive', s.id, true)"><Archive :size="13" /></button>
            <button
              class="va-stree__op"
              type="button"
              :data-danger="confirmId === s.id || undefined"
              :aria-label="confirmId === s.id ? t('sessionTree.confirmDelete') : t('sessionTree.delete')"
              :disabled="props.disabled"
              @click.stop="askRemove(s.id)"
            ><span v-if="confirmId === s.id" class="va-stree__confirm">{{ t("sessionTree.confirmPrompt") }}</span><Trash2 v-else :size="13" /></button>
          </template>
        </div>
        <p v-if="g.sessions.length === 0" class="va-stree__empty va-fade-in">{{ t("sessionTree.emptyGroup") }}</p>
          </div>
        </div>
      </Transition>
    </section>

    <p v-if="searching && groups.every((g) => g.sessions.length === 0) && orphans.length === 0" class="va-stree__empty va-stree__search-empty va-fade-in">
      {{ t("sessionTree.searchEmpty", { keyword: keyword.trim() }) }}
    </p>

    <section v-if="orphans.length" class="va-stree__group">
      <div class="va-stree__head">
        <span class="va-stree__ws">
          <span class="va-stree__ws-name">{{ t("sessionTree.ungrouped") }}</span>
          <span class="va-stree__count">{{ orphans.length }}</span>
        </span>
      </div>
      <div class="va-stree__list">
        <div class="va-stree__list-clip">
          <div
            v-for="s in orphans"
            :key="s.id"
            class="va-stree__session"
            :data-active="s.id === props.currentSessionId || undefined"
          >
            <template v-if="editingId === s.id">
              <input
                v-model="draft"
                class="va-stree__input"
                type="text"
                @keydown.enter.prevent="commitRename"
                @keydown.escape.prevent="cancelRename"
              />
              <button class="va-stree__op" type="button" :aria-label="t('conversationHeader.confirmRename')" @click="commitRename"><Check :size="14" /></button>
              <button class="va-stree__op" type="button" :aria-label="t('sessionTree.cancel')" @click="cancelRename"><X :size="14" /></button>
            </template>
            <template v-else>
              <button class="va-stree__session-main" type="button" :title="titleOf(s)" @click="pickSession(s)">
                <span v-if="s.waitingApproval" class="va-stree__dot va-stree__dot--warn" aria-hidden="true" />
                <span v-else-if="s.running" class="va-stree__dot va-stree__dot--run" aria-hidden="true" />
                <Pin v-else-if="s.pinned" class="va-stree__pin" :size="11" aria-hidden="true" />
                <span class="va-stree__session-title">{{ titleOf(s) }}</span>
                <span v-if="s.waitingApproval" class="va-stree__warn-tag">{{ t("sessionTree.pendingApproval") }}</span>
                <span class="va-stree__time">{{ fmtTime(s.updatedAt) }}</span>
              </button>
              <button class="va-stree__op" type="button" :aria-label="s.pinned ? t('sessionTree.unpin') : t('sessionTree.pin')" :disabled="props.disabled" @click.stop="emit('togglePin', s.id)">
                <PinOff v-if="s.pinned" :size="13" /><Pin v-else :size="13" />
              </button>
              <button class="va-stree__op" type="button" :aria-label="t('sessionTree.rename')" :disabled="props.disabled" @click.stop="startRename(s)"><Pen :size="13" /></button>
              <button class="va-stree__op" type="button" :aria-label="t('sessionTree.archive')" :disabled="props.disabled" @click.stop="emit('archive', s.id, true)"><Archive :size="13" /></button>
              <button
                class="va-stree__op"
                type="button"
                :data-danger="confirmId === s.id || undefined"
                :aria-label="confirmId === s.id ? t('sessionTree.confirmDelete') : t('sessionTree.delete')"
                :disabled="props.disabled"
                @click.stop="askRemove(s.id)"
              ><span v-if="confirmId === s.id" class="va-stree__confirm">{{ t("sessionTree.confirmPrompt") }}</span><Trash2 v-else :size="13" /></button>
            </template>
          </div>
        </div>
      </div>
    </section>
    </div>

    <div v-if="props.archived.length && !searching" class="va-stree__archived">
      <button class="va-stree__archived-toggle" type="button" @click="archivedOpen = !archivedOpen">
        {{ t("sessionTree.archived", { count: props.archived.length }) }}
        <ChevronDown v-if="archivedOpen" :size="14" aria-hidden="true" />
        <ChevronRight v-else :size="14" aria-hidden="true" />
      </button>
      <Transition name="va-stree-fold">
        <div v-if="archivedOpen" class="va-stree__list">
          <div class="va-stree__list-clip">
        <div v-for="s in props.archived" :key="s.id" class="va-stree__session" data-archived="true">
          <span class="va-stree__session-main va-stree__session-main--static">
            <span class="va-stree__session-title">{{ titleOf(s) }}</span>
            <span class="va-stree__time">{{ fmtTime(s.updatedAt) }}</span>
          </span>
          <button class="va-stree__op" type="button" :aria-label="t('sessionTree.restore')" :disabled="props.disabled" @click.stop="emit('archive', s.id, false)"><ArchiveRestore :size="13" /></button>
          <button
            class="va-stree__op"
            type="button"
            :data-danger="confirmId === s.id || undefined"
            :aria-label="confirmId === s.id ? t('sessionTree.confirmDelete') : t('sessionTree.delete')"
            :disabled="props.disabled"
            @click.stop="askRemove(s.id)"
          ><span v-if="confirmId === s.id" class="va-stree__confirm">{{ t("sessionTree.confirmPrompt") }}</span><Trash2 v-else :size="13" /></button>
        </div>
          </div>
        </div>
      </Transition>
    </div>

    <!-- 树底部操作区（宿主注入，如设置入口）；flex:1 吃掉剩余高度使 footer 恒沉底 -->
    <footer v-if="$slots.footer" class="va-stree__footer">
      <slot name="footer" />
    </footer>
  </div>
</template>

<style src="./VaSessionTree.css"></style>
