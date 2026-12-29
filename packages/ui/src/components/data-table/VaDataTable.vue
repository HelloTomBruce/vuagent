<script setup lang="ts">
/**
 * VaDataTable（0.9.0 W3）：ui_data_table 的渲染组件（L2 结构化行采集）。
 * 可增删行 + 单元格编辑（text/number/boolean/select 四型列）；
 * 提交契约：values = 行对象数组（与派生 resultSchema 的 items 同形状）。
 */
import { computed, ref } from "vue";
import { VaButton } from "../button";
import { VaSelect } from "../select";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

interface ColumnItem {
  key: string;
  label: string;
  type?: "text" | "number" | "boolean" | "select";
  description?: string;
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
}
type Row = Record<string, unknown>;

const props = withDefaults(
  defineProps<{
    title?: string;
    description?: string;
    columns?: ColumnItem[];
    rows?: Row[];
    minRows?: number;
    maxRows?: number;
    submitLabel?: string;
    disabled?: boolean;
    /** 422 fieldErrors（{path,message}[]）：就地回显供重填 */
    fieldErrors?: Array<{ path: string; message: string }>;
  }>(),
  {
    title: undefined,
    description: undefined,
    columns: () => [],
    rows: () => [],
    minRows: 0,
    maxRows: 50,
    submitLabel: undefined,
    disabled: false,
    fieldErrors: undefined,
  }
);

/** /values/0/env → 第 1 行「env」（嵌套路径人类化；其余原样） */
function humanizePath(path: string): string {
  const m = path.match(/^\/values\/(\d+)\/(.+)$/);
  if (m) return t("dataTable.rowPath", { row: Number(m[1]) + 1, field: m[2] });
  return path;
}

const emit = defineEmits<{
  (e: "submit", values: Row[]): void;
  (e: "cancel"): void;
}>();

const validColumns = computed(() =>
  (props.columns || []).filter(
    (c) => c && typeof c.key === "string" && c.key && !/^(?:__proto__|constructor|prototype)$/.test(c.key)
  )
);

let rowSeq = 0;
interface KeyedRow {
  id: number;
  data: Row;
  justAdded?: boolean;
}
const rows = ref<KeyedRow[]>(props.rows.map((r) => ({ id: ++rowSeq, data: { ...r } })));

const canSubmit = computed(() => !props.disabled && rows.value.length >= props.minRows);

function addRow() {
  if (props.disabled || rows.value.length >= props.maxRows) return;
  const row: Row = {};
  for (const col of validColumns.value) row[col.key] = col.type === "boolean" ? false : "";
  rows.value.push({ id: ++rowSeq, data: row, justAdded: true });
}

function removeRow(idx: number) {
  if (props.disabled) return;
  rows.value.splice(idx, 1);
}

function submitRows() {
  emit("submit", rows.value.map((entry) => ({ ...entry.data })));
}

</script>

<template>
  <div class="va-data-table" data-testid="va-data-table">
    <div class="va-data-table__head">
      <div class="va-data-table__title">{{ title ?? t('dataTable.title') }}</div>
      <span class="va-data-table__count">{{ t('dataTable.rowCount', { count: rows.length, max: maxRows }) }}</span>
    </div>
    <p v-if="description" class="va-data-table__desc">{{ description }}</p>

    <div class="va-data-table__scroll">
      <table class="va-data-table__table">
        <thead>
          <tr>
            <th v-for="col in validColumns" :key="col.key">
              {{ col.label }}<span v-if="col.required" class="va-data-table__req">*</span>
            </th>
            <th class="va-data-table__ops-col"></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(entry, idx) in rows"
            :key="entry.id"
            class="va-data-table__row"
            :class="{ 'va-data-table__row--enter': entry.justAdded }"
            @animationend="entry.justAdded = false"
          >
            <td v-for="col in validColumns" :key="col.key">
              <!-- select 列走组合库 VaSelect（对齐 VaForm TASK-092 方案 A：可搜索弹层与
                   全库交互一致）；「—」空值由 placeholder 表达，空串值仍可回传触发 422 -->
              <VaSelect
                v-if="col.type === 'select'"
                class="va-data-table__cell-select"
                size="sm"
                :model-value="(entry.data[col.key] as string) || ''"
                :options="(col.options || []).map((o) => ({ value: o.value, label: o.label }))"
                :disabled="disabled"
                :placeholder="'—'"
                @update:model-value="(v) => (entry.data[col.key] = typeof v === 'string' ? v : v[0])"
              />
              <input
                v-else-if="col.type === 'boolean'"
                v-model="entry.data[col.key]"
                type="checkbox"
                :disabled="disabled"
              />
              <input
                v-else
                v-model="entry.data[col.key]"
                :type="col.type === 'number' ? 'number' : 'text'"
                :disabled="disabled"
                class="va-data-table__cell"
              />
            </td>
            <td class="va-data-table__ops-col">
              <button
                class="va-data-table__del"
                type="button"
                :disabled="disabled || rows.length <= minRows"
                :title="rows.length <= minRows ? t('dataTable.minRows', { min: minRows }) : t('dataTable.deleteRow')"
                @click="removeRow(idx)"
              >
                ✕
              </button>
            </td>
          </tr>
          <tr v-if="rows.length === 0">
            <td :colspan="validColumns.length + 1" class="va-data-table__empty">{{ t('dataTable.empty') }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="fieldErrors?.length" class="va-data-table__errors" role="alert">
      <div v-for="(fe, i) in fieldErrors" :key="i" class="va-data-table__error">⚠ {{ humanizePath(fe.path) }}：{{ fe.message }}</div>
    </div>

    <div class="va-data-table__foot">
      <!-- 「加一行」走 va-act ghost 基类（虚线框改由组件 CSS 覆盖保留） -->
      <button class="va-act va-act--sm va-act--ghost va-data-table__add" type="button" :disabled="disabled || rows.length >= maxRows" @click="addRow">
        {{ t('dataTable.addRow') }}
      </button>
      <span class="va-data-table__spacer"></span>
      <!-- 提交/取消走组件库 VaButton（对齐 VaForm/审批卡的墨色主按钮体系） -->
      <VaButton variant="primary" :disabled="!canSubmit" @click="submitRows">
        {{ submitLabel ?? t('dataTable.submit') }}
      </VaButton>
      <VaButton variant="secondary" :disabled="disabled" @click="emit('cancel')">
        {{ t('dataTable.cancel') }}
      </VaButton>
    </div>
  </div>
</template>

<style scoped>
.va-data-table {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.va-data-table__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.va-data-table__title {
  font-weight: 600;
  font-size: 14px;
}
.va-data-table__count {
  font-size: 11.5px;
  color: var(--va-muted, #6f6d66);
  font-variant-numeric: tabular-nums;
}
.va-data-table__desc {
  margin: 0;
  font-size: 12.5px;
  color: var(--va-muted, #6f6d66);
}
.va-data-table__scroll {
  overflow-x: auto;
}
.va-data-table__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}
.va-data-table__table th {
  text-align: left;
  padding: 6px 8px;
  border-bottom: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  color: var(--va-muted, #6f6d66);
  font-weight: 500;
  white-space: nowrap;
}
.va-data-table__table td {
  padding: 4px 8px;
  border-bottom: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
}
.va-data-table__req {
  color: var(--va-danger, #d5453c);
}
.va-data-table__cell {
  width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-xs, 4px);
  font-size: 12.5px;
  background: transparent;
}
.va-data-table__ops-col {
  width: 36px;
  text-align: center;
}
.va-data-table__row--enter {
  animation: va-dt-row-in var(--va-dur-in, 180ms) var(--va-ease-out-quart, cubic-bezier(0.22, 1, 0.36, 1));
}
@keyframes va-dt-row-in {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .va-data-table__row--enter { animation: none; }
}
.va-data-table__del {
  border: none;
  background: transparent;
  color: var(--va-danger, #d5453c);
  cursor: pointer;
  font-size: 13px;
  transition: transform var(--va-dur-1, 120ms) var(--va-ease, cubic-bezier(0.22, 1, 0.36, 1)), opacity var(--va-dur-1, 120ms) var(--va-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.va-data-table__del:active:not(:disabled) { transform: scale(0.9); }
.va-data-table__del:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.va-data-table__empty {
  text-align: center;
  color: var(--va-muted, #6f6d66);
  padding: 14px 0;
}
.va-data-table__errors {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 12px;
  border: 1px solid var(--va-danger, #d5453c);
  border-radius: var(--va-radius-xs, 4px);
  background: rgba(213, 69, 60, 0.08);
}
.va-data-table__error {
  font-size: 12px;
  color: var(--va-danger, #d5453c);
}
.va-data-table__foot {
  display: flex;
  align-items: center;
  gap: 8px;
}
.va-data-table__add {
  border-style: dashed;
  border-color: var(--va-edge, rgba(26, 25, 23, 0.12));
  color: var(--va-accent, #c2410c);
  padding: 5px 10px;
  border: 1px dashed var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-xs, 4px);
  background: transparent;
  color: var(--va-accent, #c2410c);
  font-size: 12px;
  cursor: pointer;
}
.va-data-table__add:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.va-data-table__spacer {
  flex: 1;
}
</style>
