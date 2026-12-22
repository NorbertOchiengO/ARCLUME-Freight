import { from, rpc, unwrap, clean, fromOrg } from '../supabase/helpers.js'

export const listShifts = () => unwrap(fromOrg('shifts').select('*').order('start_time'))
export const saveShift = (v) => {
  const rec = clean({ name: v.name, start_time: v.start_time, end_time: v.end_time, grace_minutes: Number(v.grace_minutes ?? 10), is_active: v.is_active ?? true })
  return v.id ? unwrap(fromOrg('shifts').update(rec).eq('id', v.id).select().single()) : unwrap(fromOrg('shifts').insert(rec).select().single())
}
export const listSchedule = (fromDate, toDate) => unwrap(fromOrg('shift_schedules').select('*, shifts!shift_schedules_shift_id_fkey(name, start_time, end_time), drivers!shift_schedules_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name))').gte('work_date', fromDate).lte('work_date', toDate).order('work_date'))
export const scheduleDriver = (driverId, shiftId, workDate) => unwrap(fromOrg('shift_schedules').upsert({ driver_id: driverId, shift_id: shiftId, work_date: workDate }, { onConflict: 'driver_id,work_date' }).select().single())
export const unscheduleDriver = (id) => unwrap(fromOrg('shift_schedules').delete().eq('id', id))
export const listAttendance = (fromDate, toDate, driverId) => {
  let q = fromOrg('attendance').select('*, drivers!attendance_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name))').gte('work_date', fromDate).lte('work_date', toDate).order('work_date', { ascending: false }).limit(2000)
  if (driverId) q = q.eq('driver_id', driverId)
  return unwrap(q)
}
export const attendanceCorrections = (attendanceId) => unwrap(fromOrg('attendance_corrections').select('*, profiles!corrected_by(full_name)').eq('attendance_id', attendanceId).order('created_at', { ascending: false }))
export const adminRecordAttendance = (a) => rpc('admin_record_attendance', { p_driver: a.driverId, p_date: a.date, p_status: a.status, p_clock_in: a.clockIn || null, p_clock_out: a.clockOut || null, p_reason: a.reason, p_overtime_minutes: a.overtime ?? null })
export const clockIn = (lat, lng) => rpc('clock_in', { p_lat: lat ?? null, p_lng: lng ?? null })
export const clockOut = () => rpc('clock_out')
export const myAttendance = (limit = 31) => unwrap(fromOrg('attendance').select('*').order('work_date', { ascending: false }).limit(limit))
export const mySchedule = (fromDate, toDate) => unwrap(fromOrg('shift_schedules').select('*, shifts!shift_schedules_shift_id_fkey(name, start_time, end_time)').gte('work_date', fromDate).lte('work_date', toDate).order('work_date'))
export const markMissedShifts = () => rpc('mark_missed_shifts')
