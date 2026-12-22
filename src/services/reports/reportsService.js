import { from, rpc, unwrap, fromOrg } from '../supabase/helpers.js'
import { requireActiveOrg } from '../supabase/activeOrg.js'

export const dashboard = () => rpc('admin_dashboard', { p_org_id: requireActiveOrg() })
export const deliverySeries = (fromDate, toDate) => rpc('delivery_performance_series', { p_org_id: requireActiveOrg(), p_from: fromDate, p_to: toDate })
export const driverPerformance = (fromDate, toDate) => rpc('driver_performance', { p_org_id: requireActiveOrg(), p_from: fromDate, p_to: toDate })
export const vehicleUtilisation = (fromDate, toDate) => rpc('vehicle_utilisation', { p_org_id: requireActiveOrg(), p_from: fromDate, p_to: toDate })

export const shipmentsReport = (f, t) => unwrap(fromOrg('shipment_directory').select('reference, customer_name, origin_name, destination_name, status, est_arrival, actual_arrival, driver_name, vehicle_registration, total_weight_kg, created_at').gte('created_at', f).lte('created_at', t + 'T23:59:59').order('created_at', { ascending: false }).limit(5000))
export const invoicesReport = (f, t) => unwrap(fromOrg('invoices').select('reference, status, issue_date, due_date, subtotal, vat_amount, total, amount_paid, currency, customers(name), shipments(reference)').gte('created_at', f).lte('created_at', t + 'T23:59:59').order('created_at', { ascending: false }).limit(5000))
export const expensesReport = (f, t) => unwrap(fromOrg('expenses').select('reference, expense_date, category, amount, currency, status, vehicles(registration_number), drivers(driver_code, profiles!drivers_profile_id_fkey(full_name)), shipments(reference)').gte('expense_date', f).lte('expense_date', t).order('expense_date', { ascending: false }).limit(5000))
export const maintenanceReport = (f, t) => unwrap(fromOrg('vehicle_maintenance').select('kind, status, performed_on, scheduled_for, cost, vendor, vehicles(registration_number)').or(`performed_on.gte.${f},scheduled_for.gte.${f}`).limit(5000))
export const attendanceReport = (f, t) => unwrap(fromOrg('attendance').select('work_date, status, clock_in, clock_out, late_minutes, overtime_minutes, worked_minutes, drivers(driver_code, profiles!drivers_profile_id_fkey(full_name))').gte('work_date', f).lte('work_date', t).order('work_date', { ascending: false }).limit(5000))
export const routeEfficiency = (f, t) => unwrap(fromOrg('trips').select('reference, started_at, ended_at, odometer_start, odometer_end, assignments(reference, scheduled_start, scheduled_end, routes(name, distance_km, est_duration_min))').eq('status', 'completed').gte('ended_at', f).lte('ended_at', t + 'T23:59:59').limit(2000))
export const customerHistory = (f, t) => unwrap(fromOrg('shipment_directory').select('customer_name, customer_id, reference, status, total_weight_kg, created_at').gte('created_at', f).lte('created_at', t + 'T23:59:59').limit(5000))
