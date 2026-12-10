/**
 * 内业审查两侧核对的业务断言。
 *
 * 场景是图幅 C2：甲侧 12.6m 已受理，乙侧原记录边长留空、后来补测的 12.8m 尚未受理。
 * 这里锁定几件事：核对数量只认已受理实测；一侧缺失要退回该侧；甲侧单项能办时给出
 * 明确路径；整边未核之前不能按整边办结或出报告。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import { allRows, saveRows, storageKey } from '../data/local-store'
import { SEED_ROWS } from '../data/seed'
import { reviewCheck, listReviewChecks } from '../domain/review-check'
import {
  commitReview,
  keepWholePending,
  signJiaCorrection,
  validateAction as validateReviewAction,
} from '../domain/review'
import { reportScope, validateAction as validateReportAction, transformAction as reportTransform } from '../domain/report'
import { validateAction as validateArchiveAction } from '../domain/archive'
import { flowBoundaryReviewCheck } from '../domain/cross-module'
import { validate as validateBoundary, validateAction as validateBoundaryAction } from '../domain/boundary'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function resetData() {
  saveRows('review', clone(SEED_ROWS.review))
  saveRows('boundary', clone(SEED_ROWS.boundary))
  saveRows('report', clone(SEED_ROWS.report))
  saveRows('archive', clone(SEED_ROWS.archive))
}

/** 模拟档案员受理甲侧分宗地更正材料（对应界面上的「登记归档」）。 */
function approveJiaCorrection() {
  const archive = clone(SEED_ROWS.archive).map((row) =>
    row.id === 4 ? { ...row, status: '已确认', pending: false } : row,
  )
  saveRows('archive', archive)
}

/** 模拟审查员签发甲侧分宗地更正：审查结论落盘 + 归档材料获受理。 */
function signedJiaReviewRows() {
  return clone(SEED_ROWS.review).map((row) => (row.id === 4 ? signJiaCorrection(row) : row))
}

beforeEach(() => {
  resetData()
})

describe('图幅 C2 两侧核对', () => {
  it('空白边长的一侧不计入已核对，只有甲侧通过', () => {
    const check = reviewCheck(4)
    expect(check).not.toBeNull()
    expect(check!.mapSheet).toBe('C2')
    expect(check!.checkedCount).toBe(1)
    const jia = check!.sides.find((side) => side.side === '甲')!
    const yi = check!.sides.find((side) => side.side === '乙')!
    expect(jia.checked).toBe(true)
    expect(jia.length).toBe(12.6)
    expect(yi.checked).toBe(false)
    // 乙侧的 12.8m 未受理，不能被当成已核对边长。
    expect(yi.pending?.length).toBe(12.8)
    expect(yi.length).toBeNull()
    expect(check!.bothSidesPassed).toBe(false)
    expect(check!.wholeEdgeReviewed).toBe(false)
  })

  it('乙侧缺边原因可明确读到缺失的边', () => {
    const check = reviewCheck(4)!
    const yi = check.sides.find((side) => side.side === '乙')!
    expect(yi.reason).toContain('尚未获受理')
    expect(yi.missingEdge).toContain('C2-Y-01')
    expect(yi.records.length).toBe(2)
    expect(yi.evidence).toContain('BOUN-C2-YI-R2')
    expect(yi.reason).not.toContain('核对通过')
  })

  it('跨模块分析只报 1 条已核对界址，并标注未受理补测不计入', () => {
    const output = flowBoundaryReviewCheck().find((item) => item.targetId === 4)!
    expect(output).toBeDefined()
    expect(output.summary).toContain('核对界址 1 条')
    expect(output.summary).toContain('甲侧通过 12.6m')
    expect(output.summary).toContain('乙侧 12.8m 未受理不计入')
    expect(output.summary).not.toMatch(/核对界址 2 条/)
    expect(output.summary).toContain('整边未核')
    expect(output.status).toBe('pending')
  })

  it('整边未核时提交审查被拦下并说明该退回哪一侧', () => {
    const rows = clone(SEED_ROWS.review)
    saveRows('review', rows)
    const verdict = validateReviewAction(rows, rows.find((row) => row.id === 4)!, '提交审查')
    expect(verdict.ok).toBe(false)
    expect(verdict.message).toContain('乙侧')
    expect(verdict.message).toContain('退回乙侧')
  })

  it('退回重测必须指定一侧，不能整边退回', () => {
    const rows = clone(SEED_ROWS.review)
    saveRows('review', rows)
    const row = rows.find((item) => item.id === 4)!
    const noSide = validateReviewAction(rows, row, '退回重测')
    expect(noSide.ok).toBe(false)
    const badSide = validateReviewAction(rows, { ...row, 退回侧: '整边' }, '退回重测')
    expect(badSide.ok).toBe(false)
    const okSide = validateReviewAction(rows, { ...row, 退回侧: '乙' }, '退回重测')
    expect(okSide.ok).toBe(true)
  })

  it('只有甲侧通过时不能算整边已核，报告也不能按整边提交', () => {
    const check = reviewCheck(4)!
    expect(check.wholeEdgeReviewed).toBe(false)
    const report = clone(SEED_ROWS.report).find((row) => row.id === 4)!
    const verdict = validateReportAction([], report, '提交报告')
    expect(verdict.ok).toBe(false)
    expect(verdict.message).toMatch(/整边不得出/)
    const scope = reportScope(report)
    expect(scope.scope).not.toBe('整边')
    expect(scope.canSubmit).toBe(false)
  })

  it('甲侧分宗地更正签发后，报告可提交甲侧单项但整边仍未核', () => {
    const review = clone(SEED_ROWS.review).find((row) => row.id === 4)!
    const signed = signJiaCorrection(review)
    expect(signed['整边已核']).toBe('否')
    expect(signed['采用边长']).toBe('12.6')
    expect(signed['未受理说明']).toContain('12.8m')
    expect(signed['未受理说明']).toContain('尚未获受理')

    const rows = clone(SEED_ROWS.review)
    saveRows('review', rows.map((row) => row.id === 4 ? { ...row, ...signed } : row))
    approveJiaCorrection()
    const check = reviewCheck(4)!
    expect(check.correction?.issued).toBe(true)
    expect(check.correction?.length).toBe(12.6)
    expect(check.wholeEdgeReviewed).toBe(false)

    const report = clone(SEED_ROWS.report).find((row) => row.id === 4)!
    const verdict = validateReportAction([], report, '提交报告')
    expect(verdict.ok).toBe(true)
    expect(verdict.message).toContain('分宗地')
    expect(verdict.message).toMatch(/整边不得出/)
    const scope = reportScope(report)
    expect(scope.scope).toBe('分宗地（甲侧）')
    expect(scope.canSubmit).toBe(true)
  })

  it('整边保留待办时，甲侧单项也不能办', () => {
    const rows = clone(SEED_ROWS.review)
    saveRows('review', rows.map((row) => row.id === 4 ? { ...row, ...keepWholePending(row) } : row))
    const report = clone(SEED_ROWS.report).find((row) => row.id === 4)!
    const verdict = validateReportAction([], report, '提交报告')
    expect(verdict.ok).toBe(false)
    expect(verdict.message).toContain('甲侧单项也不能办')
    const check = reviewCheck(4)!
    expect(check.keepWholePending).toBe(true)
    expect(check.canIssueJiaCorrection).toBe(false)
  })

  it('报告重新打开时给出当前能不能提交甲侧单项', () => {
    const report = clone(SEED_ROWS.report).find((row) => row.id === 4)!
    const scope = reportScope(report)
    expect(scope.canSubmit).toBe(false)
    expect(scope.message).toMatch(/不能提交甲侧单项/)

    const signedRows = signedJiaReviewRows()
    saveRows('review', signedRows)
    approveJiaCorrection()
    const reopened = reportScope(report)
    expect(reopened.canSubmit).toBe(true)
    expect(reopened.scope).toContain('甲侧')
    expect(reopened.message).toMatch(/整边不得出/)
  })

  it('同一侧的旧缺失与新实测只有一条能作为有效依据', () => {
    const check = reviewCheck(4)!
    const yi = check.sides.find((side) => side.side === '乙')!
    expect(yi.checked).toBe(false)
    expect(yi.pending?.regNo).toBe('BOUN-C2-YI-R2')
    // 空边长记录仍是缺失原因，不等于一条有效实测。
    expect(yi.records.filter((record) => record['边长距离'] === '')).toHaveLength(1)
    const jia = check.sides.find((side) => side.side === '甲')!
    expect(jia.records).toHaveLength(1)
    expect(jia.boundaryId).toBe(4)
  })

  it('已通过的甲侧不能被退回，只能退回缺实测的一侧', () => {
    const rows = clone(SEED_ROWS.review)
    saveRows('review', rows)
    const row = rows.find((item) => item.id === 4)!
    const jia = validateReviewAction(rows, { ...row, 退回侧: '甲' }, '退回重测')
    expect(jia.ok).toBe(false)
    expect(jia.message).toContain('不能退回')
    const yi = validateReviewAction(rows, { ...row, 退回侧: '乙' }, '退回重测')
    expect(yi.ok).toBe(true)
  })

  it('甲侧分宗地已生效后，乙侧受理补齐仍可再次提交整边', () => {
    const reviewRows = signedJiaReviewRows()
    saveRows('review', reviewRows)
    approveJiaCorrection()
    const boundaries = clone(SEED_ROWS.boundary).map((row) => row.id === 6 ? { ...row, status: '已确认' } : row)
    saveRows('boundary', boundaries)
    const row = reviewRows.find((item) => item.id === 4)!
    // 分宗地办结后仍允许在整边两侧齐备时重新提交
    const verdict = validateReviewAction(reviewRows, row, '提交审查')
    expect(verdict.ok).toBe(true)
    const committed = reviewCheck(4)!
    expect(committed.reviewedWhole).toBe(true)
    expect(committed.wholeEdgeReviewed).toBe(false)
  })

  it('两侧都核齐但审查尚未提交时，报告仍不能按整边出', () => {
    const boundaries = clone(SEED_ROWS.boundary).map((row) => row.id === 6 ? { ...row, status: '已确认' } : row)
    saveRows('boundary', boundaries)
    const check = reviewCheck(4)!
    expect(check.reviewedWhole).toBe(true)
    expect(check.wholeEdgeReviewed).toBe(false)
    const report = clone(SEED_ROWS.report).find((row) => row.id === 4)!
    const verdict = validateReportAction([], report, '提交报告')
    expect(verdict.ok).toBe(false)
    expect(verdict.message).toContain('尚未按整边提交办结')
  })

  it('两侧都核齐并提交后，才允许整边已核', () => {
    const boundaries = clone(SEED_ROWS.boundary).map((row) =>
      row.id === 6 ? { ...row, status: '已确认' } : row,
    )
    saveRows('boundary', boundaries)
    const check = reviewCheck(4)!
    expect(check.bothSidesPassed).toBe(true)
    expect(check.wholeEdgeReviewed).toBe(false)

    const rows = clone(SEED_ROWS.review)
    saveRows('review', rows.map((row) => row.id === 4 ? commitReview(row) : row))
    const committed = reviewCheck(4)!
    expect(committed.wholeEdgeReviewed).toBe(true)
    expect(committed.auditNote).toContain('整边已核')
  })

  it('分宗地更正材料必须带侧别、采用边长和关联审查', () => {
    const row = clone(SEED_ROWS.archive).find((item) => item.id === 4)!
    expect(validateArchiveAction([], row, '登记归档').ok).toBe(true)
    expect(validateArchiveAction([], { ...row, 宗地侧: '' }, '登记归档').ok).toBe(false)
    expect(validateArchiveAction([], { ...row, 采用边长: '' }, '登记归档').ok).toBe(false)
    expect(validateArchiveAction([], { ...row, 关联审查: '' }, '登记归档').ok).toBe(false)
  })

  it('乙侧无权单独立卷：分宗地更正采用边长必须与该侧已受理实测一致', () => {
    const yiRow = {
      ...clone(SEED_ROWS.archive).find((item) => item.id === 4)!,
      '档案编号': 'ARCH-C2-YI',
      '宗地侧': '乙',
      '采用边长': '12.8',
      '关联审查': 'REVI-C2',
    }
    const verdict = validateArchiveAction([], yiRow, '登记归档')
    expect(verdict.ok).toBe(false)
    expect(verdict.message).toContain('乙侧没有已受理的实测')
    const mismatch = validateArchiveAction([], { ...yiRow, '宗地侧': '甲', '采用边长': '12.8' }, '登记归档')
    expect(mismatch.ok).toBe(false)
    expect(mismatch.message).toContain('不一致')
  })

  it('重测值必须显式受理并写明依据才算有效实测', () => {
    const row = clone(SEED_ROWS.boundary).find((item) => item.id === 6)!
    expect(validateBoundaryAction([], row, '受理实测').ok).toBe(true)
    const blank = { ...row, '边长距离': '' }
    expect(validateBoundaryAction([], blank, '受理实测').ok).toBe(false)
    expect(validateBoundaryAction([], { ...row, '观测依据': '' }, '受理实测').ok).toBe(false)
  })

  it('界址记录边长留空时必须说明缺的是哪条边', () => {
    expect(validateBoundary({ 界址点号: 'C2-Y-01', 相邻宗地: '宗地乙', 边长距离: '' })).toEqual([
      '缺失边（边长留空时必须说明缺失的是哪条边）',
    ])
    expect(validateBoundary({ 界址点号: 'C2-Y-01', 相邻宗地: '宗地乙', 边长距离: '', 缺失边: 'C2-Y-01（乙侧共边）' })).toEqual([])
    expect(validateBoundary({ 界址点号: 'C2-J-01', 相邻宗地: '宗地甲', 边长距离: '12.6' })).toEqual([])
  })

  it('同一份 C2 审查材料在列表中排在最前，两侧都能定位', () => {
    const checks = listReviewChecks()
    expect(checks[0].mapSheet).toBe('C2')
    expect(checks[0].sides.map((side) => side.side)).toEqual(['甲', '乙'])
  })

  it('报告提交时写入实际采用范围，重开后仍能读回', () => {
    saveRows('review', signedJiaReviewRows())
    approveJiaCorrection()
    const report = clone(SEED_ROWS.report).find((row) => row.id === 4)!
    const shaped = reportTransform(report, '提交报告')
    expect(shaped['采用范围']).toBe('分宗地（甲侧）')
    expect(shaped['整边已核']).toBe('否')
    const reopened = reportScope(shaped)
    expect(reopened.scope).toBe('分宗地（甲侧）')
  })

  it('storage key 未变，既有数据仍可读', () => {
    expect(storageKey()).toBe('survey-field-desk:entries')
    expect(allRows().boundary.some((row) => row['登记编号'] === 'BOUN-C2-YI-R2')).toBe(true)
  })
})
