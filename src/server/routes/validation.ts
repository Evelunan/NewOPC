import { ProjectError } from '../projects/store'

export function parseEventCursor(value: unknown): number {
  if (value === undefined) return 0
  if (typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value)
  throw new ProjectError('INVALID_CURSOR', '活动记录的位置无效，请刷新页面。')
}
