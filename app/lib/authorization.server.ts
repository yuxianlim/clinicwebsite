export type ClinicRole = 'administrator' | 'clinical_staff' | 'billing_staff' | 'auditor' | 'kiosk_device';
export type ClinicPermission =
  | 'appointments:read' | 'appointments:write' | 'patients:read' | 'patients:write'
  | 'staff:read' | 'staff:write' | 'billing:read' | 'billing:write'
  | 'audit:read' | 'system:read' | 'kiosk:check-in';

const grants: Record<ClinicRole, readonly ClinicPermission[]> = {
  administrator: ['appointments:read', 'appointments:write', 'patients:read', 'patients:write', 'staff:read', 'staff:write', 'billing:read', 'billing:write', 'audit:read', 'system:read', 'kiosk:check-in'],
  clinical_staff: ['appointments:read', 'appointments:write', 'patients:read', 'patients:write', 'kiosk:check-in'],
  billing_staff: ['patients:read', 'billing:read', 'billing:write'],
  auditor: ['appointments:read', 'patients:read', 'billing:read', 'audit:read', 'system:read'],
  kiosk_device: ['kiosk:check-in'],
};

export const permissionsForRole = (role: ClinicRole) => [...grants[role]];
export const roleHasPermission = (role: ClinicRole, permission: ClinicPermission) => grants[role].includes(permission);
