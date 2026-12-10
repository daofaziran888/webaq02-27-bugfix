import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'

// 领域模块按需加载：首屏只带通用工作台，避免把全部 18 个模块抬进首载脚本。
async function loadDomain(key: string): Promise<{
  validate(values: Record<string, string>): string[]
  actionTarget(action: string): string | undefined
  validateAction?(rows: EntryRow[], row: EntryRow, action: string): { ok: boolean; message: string }
  transformAction?(row: EntryRow, action: string): EntryRow
}> {
  switch (key) {
    case 'zone': return import('@/domain/zone')
    case 'control': return import('@/domain/control')
    case 'leveling': return import('@/domain/leveling')
    case 'traverse': return import('@/domain/traverse')
    case 'detail': return import('@/domain/detail')
    case 'sketch': return import('@/domain/sketch')
    case 'gnss': return import('@/domain/gnss')
    case 'photo': return import('@/domain/photo')
    case 'instrument': return import('@/domain/instrument')
    case 'monument': return import('@/domain/monument')
    case 'transform': return import('@/domain/transform')
    case 'boundary': return import('@/domain/boundary')
    case 'review': return import('@/domain/review')
    case 'report': return import('@/domain/report')
    case 'archive': return import('@/domain/archive')
    case 'calc': return import('@/domain/calc')
    case 'metadata': return import('@/domain/metadata')
    case 'handover': return import('@/domain/handover')
    default: throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  }
}
// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export async function createEntry(key: string, values: Record<string, string>): Promise<ActionResult> {
  const meta = moduleMeta(key)
  const { validate } = await loadDomain(key)
  const missing = validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export async function runAction(key: string, id: number, action: string): Promise<ActionResult> {
  const meta = moduleMeta(key)
  const { actionTarget } = await loadDomain(key)
  const target = actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const validateAction = (await loadDomain(key)).validateAction
  if (validateAction) {
    const verdict = validateAction(rows, rows[index], action)
    if (!verdict.ok) return verdict
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const transformAction = (await loadDomain(key)).transformAction
  const shaped = transformAction ? transformAction(rows[index], action) : rows[index]
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...shaped,
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}


/**
 * 退回某一侧重测：只把指定的一侧标成待重测，另一侧已通过的实测保持有效。
 * 一侧缺失时这是审查员能让外业补测的唯一入口，必须带明确侧别。
 */
export async function returnReviewSide(key: string, id: number, side: string): Promise<ActionResult> {
  const meta = moduleMeta(key)
  if (meta.key !== 'review') return { ok: false, message: '只有内业审查支持按侧退回' }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === Number(id))
  if (index < 0) return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  const row = rows[index]
  const { reviewCheck } = await import('@/domain/review-check')
  const check = reviewCheck(Number(id))
  const target = check?.sides.find((item) => item.side === side)
  if (!target) return { ok: false, message: `图幅 ${check?.mapSheet ?? ''} 上没有${side}侧可退回` }
  const { transformAction } = await loadDomain(key)
  const shaped = transformAction
    ? transformAction({ ...row, '退回侧': side, '退回原因': target.reason }, '退回重测')
    : row
  const updated: EntryRow = {
    ...shaped,
    status: '待确认',
    pending: true,
    abnormal: false,
    '退回侧': side,
    '退回原因': target.reason,
    '退回时间': new Date().toISOString().slice(0, 10),
    '整边已核': '否',
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  // 同时把这一侧的界址记录标成待重测，绘图员能直接看到缺的是哪条边。
  if (target.records.length) {
    const boundaries = listRows('boundary')
    const nextBoundaries = boundaries.map((record) =>
      target.records.some((item) => Number(item.id) === Number(record.id))
        ? { ...record, pending: true, '退回侧': side, '缺失边': target.missingEdge || record['缺失边'] }
        : record,
    )
    saveRows('boundary', nextBoundaries)
  }
  return { ok: true, message: `${meta.entity}已退回${side}侧重测，当前状态「待确认」` }
}

/** 甲侧单独签发分宗地更正材料；乙侧未受理的补测值不写进材料。 */
export async function issueJiaCorrection(key: string, id: number): Promise<ActionResult> {
  const meta = moduleMeta(key)
  if (meta.key !== 'review') return { ok: false, message: '只有内业审查支持签发分宗地更正' }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === Number(id))
  if (index < 0) return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  const { reviewCheck } = await import('@/domain/review-check')
  const check = reviewCheck(Number(id))
  if (!check?.canIssueJiaCorrection) {
    return { ok: false, message: check?.correction ? '甲侧已经签发过更正材料' : '甲侧没有已核对通过、可独立签发的实测' }
  }
  const { signJiaCorrection } = await import('@/domain/review')
  // 甲侧单项生效不等于整边审查办结：审查记录仍停在「待确认」。
  const updated: EntryRow = { ...signJiaCorrection(rows[index]), status: '待确认', pending: true, abnormal: false }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return {
    ok: true,
    message: `甲侧分宗地更正已生效（${String(updated['采用边长'])}m，${check.sides.find((side) => side.side === '甲')?.regNo}）；整边未核`,
  }
}

/** 整边保留待办：不签发甲侧单项，报告连甲侧单项也不能办。 */
export async function keepWholePending(key: string, id: number): Promise<ActionResult> {
  const meta = moduleMeta(key)
  if (meta.key !== 'review') return { ok: false, message: '只有内业审查支持整边保留待办' }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === Number(id))
  if (index < 0) return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  const { keepWholePending: keep } = await import('@/domain/review')
  const next = [...rows]
  next[index] = keep(rows[index])
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已按整边保留待办；甲侧单项暂不可签发，报告须等两侧齐备` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
