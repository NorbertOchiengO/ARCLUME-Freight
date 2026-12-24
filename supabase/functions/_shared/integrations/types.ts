// Adapter interfaces, one per category. Adapters hold NO state and read credentials only from the context handed to them.
// A provider failure must surface as a ProviderError (see http.ts): callers record it on the connection and carry on — core dispatch never depends on a provider.

export type ProviderContext = {
  orgId: string
  connectionId: string
  config: Record<string, unknown>      // non-secret configuration
  secrets: Record<string, unknown>     // decrypted credentials; never log, never return to a client
  now?: () => Date
}
export type SyncResult = { ok: boolean; pushed?: number; skipped?: number; failed?: number; error?: string }

export interface LoadSource {
  readonly provider: string
  searchLoads(ctx: ProviderContext, query: Record<string, unknown>): Promise<unknown[]>
}
export interface TrackingProvider {
  readonly provider: string
  vehicleLocations(ctx: ProviderContext): Promise<{ vehicleRef: string; lat: number; lng: number; at: string }[]>
}
export interface EldProvider extends TrackingProvider {
  driverClocks(ctx: ProviderContext): Promise<{ driverRef: string; driveSecondsLeft: number; shiftSecondsLeft: number; cycleSecondsLeft: number; at: string }[]>
}
export interface AccountingProvider {
  readonly provider: string
  pushCustomer(ctx: ProviderContext, customer: Record<string, unknown>): Promise<{ externalId: string; syncToken?: string }>
  pushInvoice(ctx: ProviderContext, invoice: Record<string, unknown>): Promise<{ externalId: string; syncToken?: string }>
  pushPayment(ctx: ProviderContext, payment: Record<string, unknown>): Promise<{ externalId: string; syncToken?: string }>
}
export interface FuelCardProvider {
  readonly provider: string
  importTransactions(ctx: ProviderContext, since: string): Promise<unknown[]>
}
export interface FactoringProvider {
  readonly provider: string
  submitPackage(ctx: ProviderContext, pkg: Record<string, unknown>): Promise<{ externalId: string }>
}
