<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div v-if="meta.key === 'review'" class="review-sides" data-testid="review-sides">
      <p class="side-note">两侧各按已受理实测核对；缺实测只退该侧，另一侧结果保留。</p>
      <button
        v-if="!checksLoaded"
        class="btn"
        data-testid="start-check"
        type="button"
        @click="startCheck"
      >
        开始逐侧核对
      </button>
      <p v-if="!checksLoaded" class="side-note" data-testid="not-started">
        尚未开始核对：列表只显示登记信息，不计入已核对数量。
      </p>
      <article
        v-for="check in checksLoaded ? reviewChecks : []"
        :key="check.reviewId"
        class="side-card"
        :data-testid="`review-check-${check.reviewId}`"
      >
        <header class="flow-card-header">
          <h4>图幅 {{ check.mapSheet || '（未填）' }} · 审查 {{ check.reviewId }}</h4>
          <span class="flow-badge" :class="check.wholeEdgeReviewed ? 'all-linked' : check.checkedCount ? 'partial-linked' : 'none-linked'">
            {{ check.wholeEdgeReviewed ? '整边已核' : check.reviewedWhole ? '两侧齐备，待提交' : `已核对 ${check.checkedCount} 条，整边未核` }}
          </span>
        </header>
        <p class="side-note">{{ check.auditNote }}；提交范围：{{ check.submitRange || '未指定' }}。</p>
        <p v-if="check.returnedSide" class="side-note" :data-testid="`returned-${check.reviewId}`">
          已退回 {{ check.returnedSide }} 侧重测；该侧有效实测受理后可再次提交。
        </p>
        <ul class="flow-output-list">
          <li
            v-for="side in check.sides"
            :key="side.side"
            class="flow-output-item"
            :class="side.checked ? 'status-linked' : side.state === 'pending' ? 'status-pending' : 'status-unlinked'"
            :data-testid="`review-side-${check.reviewId}-${side.side}`"
          >
            <span class="output-dot"></span>
            <span class="output-summary">
              <strong>{{ side.side }}侧（{{ side.parcel }}）：{{ side.checked ? `通过，采用 ${side.length}m` : '未通过' }}</strong>
              <span v-if="!side.checked">；{{ side.reason }}</span>
            </span>
          </li>
        </ul>
        <details v-for="side in check.sides" :key="`${side.side}-basis`" class="basis" :data-testid="`basis-${check.reviewId}-${side.side}`">
          <summary>{{ side.side }}侧实际观测依据</summary>
          <ul class="basis-list">
            <li v-for="record in side.records" :key="record.id">
              {{ record['登记编号'] }}｜边长 {{ record['边长距离'] || '（空）' }}｜{{ record.status }}｜{{ record['观测依据'] }}｜
              <span :class="isEffective(side, record) ? 'effective' : 'not-effective'">
                {{ isEffective(side, record) ? '有效依据' : '不计入（非已确认/未受理）' }}
              </span>
            </li>
            <li v-if="!side.records.length">无登记记录</li>
          </ul>
        </details>
        <p v-if="check.missingSides.length" class="side-note">
          只能退回 {{ check.missingSides.join('、') }}侧；{{ check.keptSides.join('、') }}侧已通过的结果保持有效。
        </p>
        <div class="row-actions">
          <button
            v-for="side in check.missingSides"
            :key="`return-${side}`"
            class="link"
            :data-testid="`return-${check.reviewId}-${side}`"
            type="button"
            @click="returnSide(check, side)"
          >
            退回{{ side }}侧重测
          </button>
          <button
            class="link"
            :data-testid="`issue-jia-${check.reviewId}`"
            type="button"
            :disabled="!check.canIssueJiaCorrection"
            @click="issueJia(check)"
          >
            签发甲侧分宗地更正
          </button>
          <button
            class="link"
            :data-testid="`keep-whole-${check.reviewId}`"
            type="button"
            :disabled="!check.canKeepWhole"
            @click="keepWhole(check)"
          >
            整边保留待办
          </button>
        </div>
      </article>
    </div>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
            <button
              v-if="meta.key === 'report' && row['图幅编号']"
              class="link"
              type="button"
              :data-testid="`scope-${row.id}`"
              @click="confirmReportScope(row)"
            >
              查看采用范围
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="requiredFields.includes(field)" />
          <small v-if="field === '边长距离' && meta.key === 'boundary'" class="field-hint">
            一侧没有实测可留空，但必须在「缺失边」写明缺的是哪条边。
          </small>
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <section v-if="meta.key === 'report' && reportScopeInfo" class="side-card" data-testid="report-scope">
      <header class="flow-card-header">
        <h4>报告采用范围：图幅 {{ reportScopeInfo.mapSheet }}</h4>
        <span class="flow-badge" :class="reportScopeInfo.canSubmit ? 'partial-linked' : 'none-linked'">
          {{ reportScopeInfo.canSubmit ? `可提交：${reportScopeInfo.scope}` : '当前不可提交' }}
        </span>
      </header>
      <p class="side-note">{{ reportScopeInfo.message }}</p>
      <ul class="flow-output-list">
        <li v-for="side in reportScopeInfo.sides" :key="side.side" class="flow-output-item" :class="side.checked ? 'status-linked' : 'status-unlinked'">
          <span class="output-dot"></span>
          <span class="output-summary">
            {{ side.side }}侧：{{ side.checked ? `采用 ${side.length}m（${side.regNo}）` : `未通过，不采用（${side.pending ? `${side.pending.length}m 未受理` : side.reason}）` }}
          </span>
        </li>
      </ul>
      <p class="side-note">同一侧的旧缺失与新实测只取已受理的一条，不会同时作为有效依据。</p>
    </section>

    <details class="cross-module-panel" data-testid="cross-module-panel" :open="showCrossModule">
      <summary class="cross-module-toggle" @click.prevent="toggleCrossModule">
        跨模块数据流分析（{{ relevantFlows.length }} 组关联）
        <span class="toggle-indicator">{{ showCrossModule ? '收起' : '展开' }}</span>
      </summary>
      <div v-if="showCrossModule" class="cross-module-body">
        <div v-if="relevantFlows.length === 0" class="empty-state">
          当前模块暂无跨模块数据流关联
        </div>
        <div v-for="flow in relevantFlows" :key="flow.id" class="flow-card">
          <div class="flow-card-header">
            <h4>{{ flow.name }}</h4>
            <span class="flow-badge" :class="flow.statusClass">{{ flow.outputCount }} 条输出</span>
          </div>
          <p class="flow-desc">{{ flow.description }}</p>
          <ul class="flow-output-list">
            <li
              v-for="(output, oi) in flow.outputs.slice(0, 5)"
              :key="oi"
              class="flow-output-item"
              :class="`status-${output.status}`"
            >
              <span class="output-dot"></span>
              <span class="output-summary">{{ output.summary }}</span>
              <span class="output-meta">{{ output.targetId }}</span>
            </li>
          </ul>
          <p v-if="flow.outputs.length > 5" class="flow-more">… 还有 {{ flow.outputs.length - 5 }} 条输出</p>
        </div>
        <button class="btn ghost" data-testid="refresh-cross-module" @click="refreshCrossModule">
          刷新跨模块分析
        </button>
      </div>
    </details>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  issueJiaCorrection,
  keepWholePending,
  listEntries,
  moduleMeta,
  returnReviewSide,
  runAction as applyAction,
} from '@/api/local-service'
import type { ActionResult } from '@/data/types'
import type { EntryRow } from '@/data/types'
import type { CrossModuleFlow } from '@/domain/cross-module'
import type { ReviewCheck } from '@/domain/review-check'

type ReviewCheckView = {
  reviewId: number
  mapSheet: string
  auditNote: string
  sides: ReviewCheck['sides']
  checkedCount: number
  reviewedWhole: boolean
  wholeEdgeReviewed: boolean
  submitRange: string
  canIssueJiaCorrection: boolean
  canKeepWhole: boolean
  returnedSide: string
  returnReason: string
  missingSides: string[]
  keptSides: string[]
}

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
// 界址记录的边长可以留空（表示这一侧没有实测），其余模块仍要求前三项必填。
const requiredFields = meta.key === 'boundary' ? meta.fields.slice(0, 2) : meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const showCrossModule = ref(false)
const reviewChecks = ref<ReviewCheckView[]>([])
const checksLoaded = ref(false)
const reportScopeInfo = ref<{
  reportId: number
  mapSheet: string
  scope: string
  canSubmit: boolean
  message: string
  sides: ReviewCheck['sides']
} | null>(null)

async function startCheck() {
  checksLoaded.value = true
  await reloadReviewChecks()
}

async function reloadReviewChecks() {
  if (meta.key !== 'review' || !checksLoaded.value) return
  const { listReviewChecks } = await import('@/domain/review-check')
  reviewChecks.value = listReviewChecks().map(toReviewCheckView)
}

function allReviews(): EntryRow[] {
  return listEntries('review').items
}

/** 重新打开报告时按图幅定位审查结论，确认每一侧是否通过、实际采用哪条长度。 */
async function refreshReportScope() {
  const row = rows.value.find((item) => Number(item.id) === reportScopeInfo.value?.reportId)
  if (row) await confirmReportScope(row)
}

async function confirmReportScope(row: EntryRow) {
  const { reviewCheck } = await import('@/domain/review-check')
  const review = allReviews().find((item) => String(item['图幅编号']).trim() === String(row['图幅编号']).trim())
  const check = review ? reviewCheck(Number(review.id)) : null
  if (!check) {
    errorMessage.value = `没有找到图幅 ${String(row['图幅编号'] || '（未填）')} 的内业审查记录`
    return
  }
  const { reportScope } = await import('@/domain/report')
  const scope = reportScope(row)
  reportScopeInfo.value = {
    reportId: Number(row.id),
    mapSheet: check.mapSheet,
    scope: scope.scope,
    canSubmit: scope.canSubmit,
    message: scope.message,
    sides: check.sides,
  }
}

/** 一侧只有一条已受理实测能作为有效依据；旧缺失与新补测不会同时有效。 */
function isEffective(side: ReviewCheck['sides'][number], record: EntryRow): boolean {
  return side.checked && Number(record.id) === side.boundaryId
}

function toReviewCheckView(check: ReviewCheck): ReviewCheckView {
  const missing = check.sides.filter((side) => !side.checked)
  return {
    reviewId: check.reviewId,
    mapSheet: check.mapSheet,
    auditNote: check.auditNote,
    sides: check.sides,
    checkedCount: check.checkedCount,
    reviewedWhole: check.reviewedWhole,
    wholeEdgeReviewed: check.wholeEdgeReviewed,
    submitRange: check.submitRange,
    returnedSide: check.returnedSide,
    returnReason: check.returnReason,
    canIssueJiaCorrection: check.canIssueJiaCorrection,
    canKeepWhole: check.canKeepWhole,
    missingSides: missing.map((side) => side.side),
    keptSides: check.sides.filter((side) => side.checked).map((side) => side.side),
  }
}

async function returnSide(check: ReviewCheckView, side: string) {
  await act(() => returnReviewSide(meta.key, check.reviewId, side))
}

async function issueJia(check: ReviewCheckView) {
  await act(() => issueJiaCorrection(meta.key, check.reviewId))
}

async function keepWhole(check: ReviewCheckView) {
  await act(() => keepWholePending(meta.key, check.reviewId))
}

/** 审查页上的按侧动作统一在这里落盘并刷新，避免把半成品行写回列表。 */
async function act(run: () => Promise<ActionResult>) {
  errorMessage.value = ''
  try {
    const result = await run()
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

// ----- 跨模块数据流面板 -----
const allFlows = ref<CrossModuleFlow[]>([])

async function refreshCrossModule() {
  const { executeAllFlows } = await import('@/domain/cross-module')
  allFlows.value = executeAllFlows()
}

const relevantFlows = computed(() => {
  return allFlows.value
    .filter(flow => flow.consumer === meta.key || flow.writer === meta.key)
    .map(flow => ({
      ...flow,
      outputCount: flow.outputs.length,
      statusClass:
        flow.outputs.every(o => o.status === 'linked') ? 'all-linked'
        : flow.outputs.some(o => o.status === 'linked') ? 'partial-linked'
        : 'none-linked',
    }))
})

function toggleCrossModule() {
  showCrossModule.value = !showCrossModule.value
  if (showCrossModule.value && allFlows.value.length === 0) {
    refreshCrossModule()
  }
}
// ---------------------------

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    if (checksLoaded.value) await reloadReviewChecks()
    if (showCrossModule.value && allFlows.value.length) await refreshCrossModule()
    if (reportScopeInfo.value) await refreshReportScope()

  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>
