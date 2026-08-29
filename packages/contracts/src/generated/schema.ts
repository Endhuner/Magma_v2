// GENERÁLT FÁJL — NE SZERKESZD KÉZZEL.
// Forrás: apps/api/src/db/schema.ts
// Újragenerálás: npm run contracts
// A CI diffeli ezt a fájlt; eltérés = build-hiba.

import { createInsertSchema, createSelectSchema } from 'drizzle-zod'
// A 'zod/v4' aljelentés kell, nem a sima 'zod': a drizzle-zod 0.8 a zod v4
// magjára épül, a telepített zod 3.25+ pedig ezt a magot a v4 aljelentés
// alatt hordozza — a sima 'zod' import (v3 API) itt típushibát adna.
import type { z } from 'zod/v4'
import * as schema from '@produktivpro/api/db/schema'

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
