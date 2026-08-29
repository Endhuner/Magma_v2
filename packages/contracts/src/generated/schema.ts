// GENERÁLT FÁJL — NE SZERKESZD KÉZZEL.
// Forrás: apps/api/src/db/schema.ts
// Újragenerálás: npm run contracts
// A CI diffeli ezt a fájlt; eltérés = build-hiba.

import { createInsertSchema, createSelectSchema } from 'drizzle-zod'
import type { z } from 'zod'
import * as schema from '../../../../apps/api/src/db/schema.ts'

/** `users` — User */
export const userSelectSchema = createSelectSchema(schema.users)
export const userInsertSchema = createInsertSchema(schema.users)
export type User = z.infer<typeof userSelectSchema>
export type UserInsert = z.infer<typeof userInsertSchema>

/** `audit_log` — AuditEntry */
export const auditEntrySelectSchema = createSelectSchema(schema.auditLog)
export const auditEntryInsertSchema = createInsertSchema(schema.auditLog)
export type AuditEntry = z.infer<typeof auditEntrySelectSchema>
export type AuditEntryInsert = z.infer<typeof auditEntryInsertSchema>

/** `trash` — TrashEntry */
export const trashEntrySelectSchema = createSelectSchema(schema.trash)
export const trashEntryInsertSchema = createInsertSchema(schema.trash)
export type TrashEntry = z.infer<typeof trashEntrySelectSchema>
export type TrashEntryInsert = z.infer<typeof trashEntryInsertSchema>

/** `app_settings` — AppSetting */
export const appSettingSelectSchema = createSelectSchema(schema.appSettings)
export const appSettingInsertSchema = createInsertSchema(schema.appSettings)
export type AppSetting = z.infer<typeof appSettingSelectSchema>
export type AppSettingInsert = z.infer<typeof appSettingInsertSchema>

/** `document_sequences` — DocumentSequence */
export const documentSequenceSelectSchema = createSelectSchema(schema.documentSequences)
export const documentSequenceInsertSchema = createInsertSchema(schema.documentSequences)
export type DocumentSequence = z.infer<typeof documentSequenceSelectSchema>
export type DocumentSequenceInsert = z.infer<typeof documentSequenceInsertSchema>

/** `attendance_punches` — AttendancePunch */
export const attendancePunchSelectSchema = createSelectSchema(schema.attendancePunches)
export const attendancePunchInsertSchema = createInsertSchema(schema.attendancePunches)
export type AttendancePunch = z.infer<typeof attendancePunchSelectSchema>
export type AttendancePunchInsert = z.infer<typeof attendancePunchInsertSchema>

/** `leave_requests` — LeaveRequest */
export const leaveRequestSelectSchema = createSelectSchema(schema.leaveRequests)
export const leaveRequestInsertSchema = createInsertSchema(schema.leaveRequests)
export type LeaveRequest = z.infer<typeof leaveRequestSelectSchema>
export type LeaveRequestInsert = z.infer<typeof leaveRequestInsertSchema>

/** `customers` — Customer */
export const customerSelectSchema = createSelectSchema(schema.customers)
export const customerInsertSchema = createInsertSchema(schema.customers)
export type Customer = z.infer<typeof customerSelectSchema>
export type CustomerInsert = z.infer<typeof customerInsertSchema>

/** `products` — Product */
export const productSelectSchema = createSelectSchema(schema.products)
export const productInsertSchema = createInsertSchema(schema.products)
export type Product = z.infer<typeof productSelectSchema>
export type ProductInsert = z.infer<typeof productInsertSchema>

/** `materials` — Material */
export const materialSelectSchema = createSelectSchema(schema.materials)
export const materialInsertSchema = createInsertSchema(schema.materials)
export type Material = z.infer<typeof materialSelectSchema>
export type MaterialInsert = z.infer<typeof materialInsertSchema>

/** `tools` — Tool */
export const toolSelectSchema = createSelectSchema(schema.tools)
export const toolInsertSchema = createInsertSchema(schema.tools)
export type Tool = z.infer<typeof toolSelectSchema>
export type ToolInsert = z.infer<typeof toolInsertSchema>

/** `machines` — Machine */
export const machineSelectSchema = createSelectSchema(schema.machines)
export const machineInsertSchema = createInsertSchema(schema.machines)
export type Machine = z.infer<typeof machineSelectSchema>
export type MachineInsert = z.infer<typeof machineInsertSchema>

/** `machine_maintenance` — MachineMaintenance */
export const machineMaintenanceSelectSchema = createSelectSchema(schema.machineMaintenance)
export const machineMaintenanceInsertSchema = createInsertSchema(schema.machineMaintenance)
export type MachineMaintenance = z.infer<typeof machineMaintenanceSelectSchema>
export type MachineMaintenanceInsert = z.infer<typeof machineMaintenanceInsertSchema>

/** `orders` — Order */
export const orderSelectSchema = createSelectSchema(schema.orders)
export const orderInsertSchema = createInsertSchema(schema.orders)
export type Order = z.infer<typeof orderSelectSchema>
export type OrderInsert = z.infer<typeof orderInsertSchema>

/** `delivery_notes` — DeliveryNote */
export const deliveryNoteSelectSchema = createSelectSchema(schema.deliveryNotes)
export const deliveryNoteInsertSchema = createInsertSchema(schema.deliveryNotes)
export type DeliveryNote = z.infer<typeof deliveryNoteSelectSchema>
export type DeliveryNoteInsert = z.infer<typeof deliveryNoteInsertSchema>

/** `inventory_items` — InventoryItem */
export const inventoryItemSelectSchema = createSelectSchema(schema.inventoryItems)
export const inventoryItemInsertSchema = createInsertSchema(schema.inventoryItems)
export type InventoryItem = z.infer<typeof inventoryItemSelectSchema>
export type InventoryItemInsert = z.infer<typeof inventoryItemInsertSchema>

/** `inventory_transactions` — InventoryTransaction */
export const inventoryTransactionSelectSchema = createSelectSchema(schema.inventoryTransactions)
export const inventoryTransactionInsertSchema = createInsertSchema(schema.inventoryTransactions)
export type InventoryTransaction = z.infer<typeof inventoryTransactionSelectSchema>
export type InventoryTransactionInsert = z.infer<typeof inventoryTransactionInsertSchema>

/** `production_shifts` — ProductionShift */
export const productionShiftSelectSchema = createSelectSchema(schema.productionShifts)
export const productionShiftInsertSchema = createInsertSchema(schema.productionShifts)
export type ProductionShift = z.infer<typeof productionShiftSelectSchema>
export type ProductionShiftInsert = z.infer<typeof productionShiftInsertSchema>

/** `production_defects` — ProductionDefect */
export const productionDefectSelectSchema = createSelectSchema(schema.productionDefects)
export const productionDefectInsertSchema = createInsertSchema(schema.productionDefects)
export type ProductionDefect = z.infer<typeof productionDefectSelectSchema>
export type ProductionDefectInsert = z.infer<typeof productionDefectInsertSchema>

/** `production_logs` — ProductionLog */
export const productionLogSelectSchema = createSelectSchema(schema.productionLogs)
export const productionLogInsertSchema = createInsertSchema(schema.productionLogs)
export type ProductionLog = z.infer<typeof productionLogSelectSchema>
export type ProductionLogInsert = z.infer<typeof productionLogInsertSchema>

/** `machine_planning_assignments` — MachinePlanningAssignment */
export const machinePlanningAssignmentSelectSchema = createSelectSchema(schema.machinePlanningAssignments)
export const machinePlanningAssignmentInsertSchema = createInsertSchema(schema.machinePlanningAssignments)
export type MachinePlanningAssignment = z.infer<typeof machinePlanningAssignmentSelectSchema>
export type MachinePlanningAssignmentInsert = z.infer<typeof machinePlanningAssignmentInsertSchema>

/** `machine_planning_log` — MachinePlanningLogEntry */
export const machinePlanningLogEntrySelectSchema = createSelectSchema(schema.machinePlanningLog)
export const machinePlanningLogEntryInsertSchema = createInsertSchema(schema.machinePlanningLog)
export type MachinePlanningLogEntry = z.infer<typeof machinePlanningLogEntrySelectSchema>
export type MachinePlanningLogEntryInsert = z.infer<typeof machinePlanningLogEntryInsertSchema>

/** `document_templates` — DocumentTemplate */
export const documentTemplateSelectSchema = createSelectSchema(schema.documentTemplates)
export const documentTemplateInsertSchema = createInsertSchema(schema.documentTemplates)
export type DocumentTemplate = z.infer<typeof documentTemplateSelectSchema>
export type DocumentTemplateInsert = z.infer<typeof documentTemplateInsertSchema>

/** `template_bindings` — TemplateBinding */
export const templateBindingSelectSchema = createSelectSchema(schema.templateBindings)
export const templateBindingInsertSchema = createInsertSchema(schema.templateBindings)
export type TemplateBinding = z.infer<typeof templateBindingSelectSchema>
export type TemplateBindingInsert = z.infer<typeof templateBindingInsertSchema>

/** `document_template_versions` — DocumentTemplateVersion */
export const documentTemplateVersionSelectSchema = createSelectSchema(schema.documentTemplateVersions)
export const documentTemplateVersionInsertSchema = createInsertSchema(schema.documentTemplateVersions)
export type DocumentTemplateVersion = z.infer<typeof documentTemplateVersionSelectSchema>
export type DocumentTemplateVersionInsert = z.infer<typeof documentTemplateVersionInsertSchema>

/** `messages` — Message */
export const messageSelectSchema = createSelectSchema(schema.messages)
export const messageInsertSchema = createInsertSchema(schema.messages)
export type Message = z.infer<typeof messageSelectSchema>
export type MessageInsert = z.infer<typeof messageInsertSchema>

/** `quotes` — Quote */
export const quoteSelectSchema = createSelectSchema(schema.quotes)
export const quoteInsertSchema = createInsertSchema(schema.quotes)
export type Quote = z.infer<typeof quoteSelectSchema>
export type QuoteInsert = z.infer<typeof quoteInsertSchema>

/** `price_lists` — PriceList */
export const priceListSelectSchema = createSelectSchema(schema.priceLists)
export const priceListInsertSchema = createInsertSchema(schema.priceLists)
export type PriceList = z.infer<typeof priceListSelectSchema>
export type PriceListInsert = z.infer<typeof priceListInsertSchema>

/** `product_datasheets` — ProductDatasheet */
export const productDatasheetSelectSchema = createSelectSchema(schema.productDatasheets)
export const productDatasheetInsertSchema = createInsertSchema(schema.productDatasheets)
export type ProductDatasheet = z.infer<typeof productDatasheetSelectSchema>
export type ProductDatasheetInsert = z.infer<typeof productDatasheetInsertSchema>

/** `filled_forms` — FilledForm */
export const filledFormSelectSchema = createSelectSchema(schema.filledForms)
export const filledFormInsertSchema = createInsertSchema(schema.filledForms)
export type FilledForm = z.infer<typeof filledFormSelectSchema>
export type FilledFormInsert = z.infer<typeof filledFormInsertSchema>
