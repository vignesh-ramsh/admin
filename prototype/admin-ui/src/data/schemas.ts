import type { SchemaField, SchemaFileContent } from "@engine/api/types";

/* Sample schema files, in the exact on-disk JSON shape admin's
   get_schema_file returns (SchemaFileContent from the real api/types.ts). */

export interface SchemaFile {
  plugin: string;
  kind: "schemas" | "patches";
  /** File stem: "Employee". For a patch, the stem of the table it patches. */
  name: string;
  content: SchemaFileContent;
  /** false = written to disk but never migrated. */
  applied: boolean;
  /** Managed by its own screen in the real console (PROTECTED_TABLES). */
  readOnly?: boolean;
}

let n = 0;
const f = (name: string, type: string, extra: Partial<SchemaField> = {}): SchemaField => ({
  id: "AA" + String(++n).padStart(2, "0"),
  name,
  type,
  ...(type === "STRING" && extra.length === undefined ? { length: 140 } : {}),
  ...extra,
});
const reset = () => (n = 0);

function schema(plugin: string, name: string, build: () => Omit<SchemaFileContent, "fields"> & { fields: SchemaField[] }, applied = true, readOnly = false): SchemaFile {
  reset();
  return { plugin, kind: "schemas", name, content: build(), applied, readOnly };
}
function patch(plugin: string, name: string, fields: () => SchemaField[]): SchemaFile {
  reset();
  return { plugin, kind: "patches", name, content: { fields: fields() }, applied: true };
}

export const SCHEMA_FILES: SchemaFile[] = [
  schema("hr", "Employee", () => ({
    audit: true,
    fields: [
      f("employee_code", "STRING", { length: 20, required: true, unique: true, group: "Identity" }),
      f("full_name", "STRING", { required: true, group: "Identity" }),
      f("email", "EMAIL", { length: 254, required: true, unique: true, group: "Identity" }),
      f("phone", "PHONE", { length: 32, group: "Identity" }),
      f("avatar", "FILE", { list: false, group: "Identity" }),
      f("department", "REFERENCE", { target: "Department", target_field: "name", required: true, group: "Employment" }),
      f("designation", "SELECT", { length: 40, options: ["Engineer", "Senior Engineer", "Staff Engineer", "Manager", "Director", "Analyst", "Designer"], group: "Employment" }),
      f("status", "SELECT", { length: 20, required: true, options: ["Active", "Probation", "On Leave", "Inactive"], default: "Active", group: "Employment" }),
      f("joined_on", "DATE", { required: true, group: "Employment" }),
      f("manager", "REFERENCE", { target: "Employee", target_field: "full_name", list: false, group: "Employment" }),
      f("is_remote", "BOOLEAN", { group: "Employment" }),
      f("salary", "DECIMAL", { precision: 12, scale: 2, group: "Compensation" }),
      f("currency", "SELECT", { length: 3, options: ["INR", "USD", "EUR", "GBP"], default: "INR", group: "Compensation" }),
      f("skills", "JSON", { list: false, group: "Other" }),
      f("emergency_contacts", "TABLE", { target: "EmergencyContact", group: "Other" }),
      f("notes", "TEXT", { list: false, group: "Other" }),
    ],
    index: [{ key: "idx_employee_department_status", fields: ["department", "status"] }],
  })),
  schema("hr", "Department", () => ({
    fields: [
      f("code", "STRING", { length: 12, required: true, unique: true }),
      f("name", "STRING", { length: 80, required: true, unique: true }),
      f("cost_center", "STRING", { length: 20 }),
      f("head", "REFERENCE", { target: "Employee", target_field: "full_name" }),
      f("budget", "DECIMAL", { precision: 14, scale: 2 }),
      f("active", "BOOLEAN", { default: true }),
    ],
  })),
  schema("hr", "EmergencyContact", () => ({
    child: true,
    fields: [
      f("contact_name", "STRING", { required: true }),
      f("relation", "SELECT", { length: 20, options: ["Spouse", "Parent", "Sibling", "Friend", "Other"] }),
      f("phone", "PHONE", { length: 32, required: true }),
      f("is_primary", "BOOLEAN"),
    ],
  })),
  schema("hr", "LeaveRequest", () => ({
    audit: true,
    fields: [
      f("request_no", "STRING", { length: 16, required: true, unique: true }),
      f("employee", "REFERENCE", { target: "Employee", target_field: "full_name", required: true }),
      f("leave_type", "SELECT", { length: 20, required: true, options: ["Annual", "Sick", "Parental", "Unpaid", "Comp-off"] }),
      f("from_date", "DATE", { required: true }),
      f("to_date", "DATE", { required: true }),
      f("days", "DECIMAL", { precision: 4, scale: 1 }),
      f("status", "SELECT", { length: 20, options: ["Pending", "Approved", "Rejected", "Cancelled"], default: "Pending" }),
      f("approver", "REFERENCE", { target: "Employee", target_field: "full_name" }),
      f("reason", "TEXT", { list: false }),
    ],
    unique_together: [{ key: "uniq_leave_employee_from", fields: ["employee", "from_date"] }],
  })),
  schema("hr", "Holiday", () => ({
    fields: [
      f("holiday_date", "DATE", { required: true, unique: true }),
      f("title", "STRING", { length: 80, required: true }),
      f("region", "SELECT", { length: 8, options: ["All", "IN", "US", "EU"] }),
      f("optional", "BOOLEAN"),
    ],
  }), false),
  schema("crm", "Customer", () => ({
    audit: true,
    fields: [
      f("account_no", "STRING", { length: 16, required: true, unique: true }),
      f("company", "STRING", { required: true }),
      f("industry", "SELECT", { length: 30, options: ["Software", "Manufacturing", "Retail", "Healthcare", "Finance", "Logistics"] }),
      f("country", "SELECT", { length: 2, options: ["IN", "US", "GB", "DE", "SG", "AE"] }),
      f("contact_email", "EMAIL", { length: 254 }),
      f("annual_revenue", "DECIMAL", { precision: 16, scale: 2 }),
      f("tier", "SELECT", { length: 12, options: ["Strategic", "Growth", "SMB"] }),
      f("owner", "REFERENCE", { target: "Employee", target_field: "full_name" }),
      f("since", "DATE"),
    ],
  })),
  schema("crm", "Deal", () => ({
    audit: true,
    fields: [
      f("deal_no", "STRING", { length: 16, required: true, unique: true }),
      f("title", "STRING", { required: true }),
      f("customer", "REFERENCE", { target: "Customer", target_field: "company", required: true }),
      f("stage", "SELECT", { length: 16, options: ["Lead", "Qualified", "Proposal", "Negotiation", "Won", "Lost"] }),
      f("amount", "DECIMAL", { precision: 14, scale: 2 }),
      f("probability", "INT"),
      f("close_date", "DATE"),
      f("owner", "REFERENCE", { target: "Employee", target_field: "full_name" }),
    ],
  })),
  schema("inventory", "Product", () => ({
    fields: [
      f("sku", "STRING", { length: 24, required: true, unique: true }),
      f("name", "STRING", { required: true }),
      f("category", "SELECT", { length: 24, options: ["Hardware", "Accessories", "Networking", "Storage", "Software"] }),
      f("unit_price", "DECIMAL", { precision: 12, scale: 2 }),
      f("stock_qty", "INT"),
      f("reorder_level", "INT"),
      f("active", "BOOLEAN", { default: true }),
      f("specs", "JSON", { list: false }),
    ],
  })),
  schema("inventory", "Warehouse", () => ({
    fields: [
      f("code", "STRING", { length: 12, required: true, unique: true }),
      f("name", "STRING", { required: true }),
      f("city", "STRING", { length: 60 }),
      f("capacity", "INT"),
    ],
  })),
  schema("inventory", "StockMove", () => ({
    fields: [
      f("move_no", "STRING", { length: 16, required: true, unique: true }),
      f("product", "REFERENCE", { target: "Product", target_field: "name", required: true }),
      f("warehouse", "REFERENCE", { target: "Warehouse", target_field: "name", required: true }),
      f("direction", "SELECT", { length: 10, options: ["In", "Out", "Transfer"] }),
      f("qty", "INT", { required: true }),
      f("moved_at", "DATETIME"),
    ],
  })),
  schema("authn", "_users", () => ({
    system: true,
    fields: [
      f("id", "UUID", { primary_key: true }),
      f("email", "EMAIL", { length: 254, required: true, unique: true }),
      f("full_name", "STRING"),
      f("status", "SELECT", { length: 12, options: ["Active", "Inactive", "Locked"] }),
      f("last_login_at", "DATETIME"),
    ],
  }), true, true),
  schema("authn", "_roles", () => ({
    system: true,
    fields: [
      f("id", "UUID", { primary_key: true }),
      f("name", "STRING", { length: 60, required: true, unique: true }),
      f("description", "TEXT"),
    ],
  }), true, true),
  schema("authn", "_sessions", () => ({
    system: true,
    fields: [
      f("id", "UUID", { primary_key: true }),
      f("user_email", "EMAIL", { length: 254 }),
      f("session_type", "SELECT", { length: 12, options: ["browser", "api"] }),
      f("ip_address", "STRING", { length: 45 }),
      f("expires_at", "DATETIME"),
    ],
  }), true, true),
  schema("filer", "_files", () => ({
    system: true,
    fields: [
      f("id", "UUID", { primary_key: true }),
      f("filename", "STRING", { length: 255, required: true }),
      f("content_type", "STRING", { length: 100 }),
      f("size", "BIGINT"),
      f("scan_status", "SELECT", { length: 10, options: ["Clean", "Pending", "Infected"] }),
    ],
  }), true, true),
  patch("payroll", "Employee", () => [
    f("bank_account", "STRING", { length: 34, group: "Payroll" }),
    f("ifsc_code", "STRING", { length: 11, group: "Payroll" }),
    f("pan_number", "STRING", { length: 10, unique: true, group: "Payroll" }),
    f("tax_regime", "SELECT", { length: 4, options: ["Old", "New"], default: "New", group: "Payroll" }),
  ]),
  patch("crm", "Product", () => [f("crm_category", "SELECT", { length: 24, options: ["Core", "Add-on", "Service"] })]),
];

export const PLUGINS = ["hr", "crm", "inventory", "payroll", "authn", "filer"];
