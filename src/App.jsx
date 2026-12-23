import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { MotionConfig } from 'motion/react'
import Home from './pages/Home.jsx'
import { AuthProvider } from './contexts/AuthContext.jsx'
import { ToastProvider } from './contexts/ToastContext.jsx'
import { NotificationsProvider } from './contexts/NotificationsContext.jsx'
import RequireRole from './components/app/RequireRole.jsx'
import { Spinner } from './components/app/primitives.jsx'
import { STAFF_ROLES } from './lib/status.js'

// The public site stays in the main bundle; the application is split into lazy chunks so visitors never download it.
const Login = lazy(() => import('./pages/auth/Login.jsx'))
const ForgotPassword = lazy(() => import('./pages/auth/ForgotPassword.jsx'))
const SetPassword = lazy(() => import('./pages/auth/SetPassword.jsx'))
const Unauthorized = lazy(() => import('./pages/auth/Unauthorized.jsx'))
const NotFound = lazy(() => import('./pages/auth/Unauthorized.jsx').then((m) => ({ default: m.NotFound })))
const AdminLayout = lazy(() => import('./layouts/AdminLayout.jsx'))
const DriverLayout = lazy(() => import('./layouts/DriverLayout.jsx'))

const A = (name) => lazy(() => import(`./pages/admin/${name}.jsx`))
const D = (name) => lazy(() => import(`./pages/driver/${name}.jsx`))

const admin = {
  Overview: A('Overview'), Shipments: A('Shipments'), ShipmentNew: A('ShipmentNew'), ShipmentDetail: A('ShipmentDetail'),
  Dispatch: A('Dispatch'), Routes: A('Routes'), Tracking: A('Tracking'), Drivers: A('Drivers'), DriverDetail: A('DriverDetail'),
  Vehicles: A('Vehicles'), VehicleDetail: A('VehicleDetail'), Customers: A('Customers'), Attendance: A('Attendance'),
  Documents: A('Documents'), Finance: A('Finance'), Expenses: A('Expenses'), Incidents: A('Incidents'), Quotes: A('Quotes'),
  Reports: A('Reports'), Settings: A('Settings'),
}
const driver = {
  Today: D('Today'), Assignments: D('Assignments'), AssignmentDetail: D('AssignmentDetail'), Journey: D('Journey'), Documents: D('Documents'),
  Incidents: D('Incidents'), Expenses: D('Expenses'), Attendance: D('Attendance'), Profile: D('Profile'), Notifications: D('Notifications'),
}

const Loading = () => <div className="grid min-h-[50vh] place-items-center"><Spinner className="h-8 w-8" /></div>

export default function App() {
  // reducedMotion="user" makes Motion skip transform/layout animation
  // whenever the visitor has "reduce motion" enabled in their OS.
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <NotificationsProvider>
              <Suspense fallback={<Loading />}>
                <Routes>
                  <Route path="/" element={<Home />} />
                  <Route path="/login" element={<Login />} />
                  <Route path="/forgot-password" element={<ForgotPassword />} />
                  <Route path="/reset-password" element={<SetPassword mode="reset" />} />
                  <Route path="/accept-invite" element={<SetPassword mode="invite" />} />
                  <Route path="/change-password" element={<SetPassword mode="first" />} />

                  <Route path="/admin" element={<RequireRole roles={STAFF_ROLES}><AdminLayout /></RequireRole>}>
                    <Route index element={<admin.Overview />} />
                    <Route path="unauthorized" element={<Unauthorized />} />
                    <Route path="shipments" element={<RequireRole permission="shipments.view"><admin.Shipments /></RequireRole>} />
                    <Route path="shipments/new" element={<RequireRole permission="shipments.manage"><admin.ShipmentNew /></RequireRole>} />
                    <Route path="shipments/:id" element={<RequireRole permission="shipments.view"><admin.ShipmentDetail /></RequireRole>} />
                    <Route path="dispatch" element={<RequireRole permission="dispatch.manage"><admin.Dispatch /></RequireRole>} />
                    <Route path="routes" element={<RequireRole permission="routes.manage"><admin.Routes /></RequireRole>} />
                    <Route path="tracking" element={<RequireRole permission="tracking.view"><admin.Tracking /></RequireRole>} />
                    <Route path="drivers" element={<RequireRole permission="drivers.view"><admin.Drivers /></RequireRole>} />
                    <Route path="drivers/:id" element={<RequireRole permission="drivers.view"><admin.DriverDetail /></RequireRole>} />
                    <Route path="vehicles" element={<RequireRole permission="vehicles.view"><admin.Vehicles /></RequireRole>} />
                    <Route path="vehicles/:id" element={<RequireRole permission="vehicles.view"><admin.VehicleDetail /></RequireRole>} />
                    <Route path="customers" element={<RequireRole permission="shipments.view"><admin.Customers /></RequireRole>} />
                    <Route path="attendance" element={<RequireRole permission="attendance.manage"><admin.Attendance /></RequireRole>} />
                    <Route path="documents" element={<RequireRole permission="documents.view"><admin.Documents /></RequireRole>} />
                    <Route path="finance" element={<RequireRole permission="finance.view"><admin.Finance /></RequireRole>} />
                    <Route path="expenses" element={<RequireRole permission="expenses.review"><admin.Expenses /></RequireRole>} />
                    <Route path="incidents" element={<RequireRole permission="incidents.manage"><admin.Incidents /></RequireRole>} />
                    <Route path="quotes" element={<RequireRole permission="shipments.view"><admin.Quotes /></RequireRole>} />
                    <Route path="reports" element={<RequireRole permission="reports.view"><admin.Reports /></RequireRole>} />
                    <Route path="settings" element={<admin.Settings />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>

                  <Route path="/driver" element={<RequireRole roles={['driver']}><DriverLayout /></RequireRole>}>
                    <Route index element={<driver.Today />} />
                    <Route path="assignments" element={<driver.Assignments />} />
                    <Route path="assignments/:id" element={<driver.AssignmentDetail />} />
                    <Route path="documents" element={<driver.Documents />} />
                    <Route path="journey" element={<driver.Journey />} />
                    <Route path="incidents" element={<driver.Incidents />} />
                    <Route path="expenses" element={<driver.Expenses />} />
                    <Route path="attendance" element={<driver.Attendance />} />
                    <Route path="profile" element={<driver.Profile />} />
                    <Route path="notifications" element={<driver.Notifications />} />
                    <Route path="*" element={<Navigate to="/driver" replace />} />
                  </Route>

                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </NotificationsProvider>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </MotionConfig>
  )
}
