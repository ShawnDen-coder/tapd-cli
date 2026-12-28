import { z } from 'zod'
import { decimalIdPattern, fieldPattern } from './input.js'

export const TAPD_MAX_LIMIT = 200
export const TAPD_DEFAULT_LIMIT = 25

export const decimalIdSchema = z
  .string()
  .regex(decimalIdPattern, 'Expected a positive decimal ID string.')

export const fieldNameSchema = z
  .string()
  .regex(fieldPattern, 'Expected a valid TAPD field name (letters, digits, underscores).')

export const entityNameSchema = z.string().min(1)

export const findRequestSchema = z
  .strictObject({
    entity: entityNameSchema,
    workspace_id: decimalIdSchema,
    filters: z.record(z.string(), z.string()).default({}),
    fields: z.array(fieldNameSchema).min(1).max(100).optional(),
    order: z.string().min(1).optional(),
    removed: z.boolean().default(false),
    limit: z.int().min(1).max(TAPD_MAX_LIMIT).default(TAPD_DEFAULT_LIMIT),
    page: z.int().min(1).default(1),
  })
  .refine((req) => (req.page - 1) * req.limit <= Number.MAX_SAFE_INTEGER, {
    message: 'Pagination offset exceeds safe integer range.',
    path: ['page'],
  })

export const countRequestSchema = z.strictObject({
  entity: entityNameSchema,
  workspace_id: decimalIdSchema,
  filters: z.record(z.string(), z.string()).default({}),
})

export const getRequestSchema = z.strictObject({
  entity: entityNameSchema,
  id: decimalIdSchema,
  workspace_id: decimalIdSchema,
  fields: z.array(fieldNameSchema).min(1).max(100).optional(),
})

export const createRequestSchema = z.strictObject({
  entity: entityNameSchema,
  workspace_id: decimalIdSchema,
  data: z.record(z.string(), z.unknown()).refine((obj) => Object.keys(obj).length > 0, {
    message: 'Expected at least one field in data.',
  }),
})

export const updateRequestSchema = z.strictObject({
  entity: entityNameSchema,
  id: decimalIdSchema,
  workspace_id: decimalIdSchema,
  data: z.record(z.string(), z.unknown()).refine((obj) => Object.keys(obj).length > 0, {
    message: 'Expected at least one field in data.',
  }),
  multiUserModes: z.record(z.string(), z.enum(['set', 'add', 'remove'])).optional(),
})

export const deleteRequestSchema = z.strictObject({
  entity: entityNameSchema,
  id: decimalIdSchema,
  workspace_id: decimalIdSchema,
})

export const commentListRequestSchema = z.strictObject({
  entity: entityNameSchema,
  id: decimalIdSchema,
  workspace_id: decimalIdSchema,
  limit: z.int().min(1).max(TAPD_MAX_LIMIT).default(TAPD_DEFAULT_LIMIT),
  page: z.int().min(1).default(1),
})

export const commentCreateRequestSchema = z.strictObject({
  entity: entityNameSchema,
  id: decimalIdSchema,
  workspace_id: decimalIdSchema,
  body: z.string().min(1),
  title: z.string().optional(),
})

export type FindRequest = z.infer<typeof findRequestSchema>
export type CountRequest = z.infer<typeof countRequestSchema>
export type GetRequest = z.infer<typeof getRequestSchema>
export type CreateRequest = z.infer<typeof createRequestSchema>
export type UpdateRequest = z.infer<typeof updateRequestSchema>
export type DeleteRequest = z.infer<typeof deleteRequestSchema>
