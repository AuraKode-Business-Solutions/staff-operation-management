/**
 * Synthetic demo fixtures for Phase 1.
 *
 * SAFETY:
 * - Strictly for local development, CI, and explicitly opted-in staging tests.
 * - Never imported by runtime code under `src/` or `worker/`.
 * - Uses reserved `.example.invalid` email addresses (RFC 2606 / 6761) and no real credentials.
 * - Loaded exclusively through `prisma/seed.ts`, which refuses to run in production.
 */

import type {
  CapabilityKey,
  DeviceStatus,
  DeviceType,
  EmploymentType,
  IndustryTemplate,
  OrganizationRole,
  RoundingRule,
  WorkplaceType,
} from "@prisma/client";

export interface SyntheticWorkplace {
  id: string;
  code: string;
  name: string;
  type: WorkplaceType;
  timezone: string;
  geofenceRadiusMeters: number;
  /** Placeholder non-personal coordinates for geofence test scenarios (Phase 5 / 11). */
  latitude: number | null;
  longitude: number | null;
}

export interface SyntheticDepartment {
  id: string;
  code: string;
  name: string;
}

export interface SyntheticUser {
  id: string;
  email: string;
  displayName: string;
}

export interface SyntheticMembership {
  id: string;
  userId: string;
  role: OrganizationRole;
  workplaceId: string | null;
}

export interface SyntheticEmployee {
  id: string;
  userId: string | null;
  employeeCode: string;
  fullName: string;
  employmentType: EmploymentType;
  primaryWorkplaceId: string;
  departmentId: string | null;
  managerEmployeeId: string | null;
  joinDate: string;
}

export interface SyntheticDevice {
  id: string;
  workplaceId: string;
  deviceCode: string;
  label: string;
  type: DeviceType;
  status: DeviceStatus;
  lastHeartbeatAt: string | null;
}

export interface SyntheticTenantFixture {
  id: string;
  slug: string;
  name: string;
  industryTemplate: IndustryTemplate;
  timezone: string;
  currency: string;
  roundingRule: RoundingRule;
  capabilities: Record<CapabilityKey, boolean>;
  workplaces: SyntheticWorkplace[];
  departments: SyntheticDepartment[];
  memberships: SyntheticMembership[];
  employees: SyntheticEmployee[];
  devices: SyntheticDevice[];
}

// Canonical deterministic IDs (UUID v4-shaped, safe for idempotent upserts & tests)
export const SYNTHETIC_ORG_IDS = {
  office: "11111111-1111-4111-8111-111111111111",
  retail: "22222222-2222-4222-8222-222222222222",
  distributor: "33333333-3333-4333-8333-333333333333",
} as const;

export const SYNTHETIC_USER_IDS = {
  // Canonical Phase 1 owner (also secondary ADMIN in Retail to test multi-org switch in Phase 2)
  officeOwner: "aaaaaaaa-0001-4001-8001-000000000001",
  officeManager: "aaaaaaaa-0001-4001-8001-000000000002",
  officeEmployee: "aaaaaaaa-0001-4001-8001-000000000003",

  retailOwner: "bbbbbbbb-0002-4002-8002-000000000001",
  // Canonical Phase 1 branch-scoped manager (Indiranagar store only)
  retailManagerIndiranagar: "bbbbbbbb-0002-4002-8002-000000000002",
  retailAssociateIndiranagar: "bbbbbbbb-0002-4002-8002-000000000003",
  retailAssociateKoramangala: "bbbbbbbb-0002-4002-8002-000000000004",

  distributorOwner: "cccccccc-0003-4003-8003-000000000001",
  distributorManager: "cccccccc-0003-4003-8003-000000000002",
  distributorWarehouseStaff: "cccccccc-0003-4003-8003-000000000003",
  distributorFieldRep: "cccccccc-0003-4003-8003-000000000004",
} as const;

export const SYNTHETIC_USERS: SyntheticUser[] = [
  {
    id: SYNTHETIC_USER_IDS.officeOwner,
    email: "owner.northstar@example.invalid",
    displayName: "Ananya Rao (Synthetic Owner)",
  },
  {
    id: SYNTHETIC_USER_IDS.officeManager,
    email: "manager.northstar@example.invalid",
    displayName: "Vikram Menon (Synthetic Office Manager)",
  },
  {
    id: SYNTHETIC_USER_IDS.officeEmployee,
    email: "employee.northstar@example.invalid",
    displayName: "Priya Nair (Synthetic Employee)",
  },
  {
    id: SYNTHETIC_USER_IDS.retailOwner,
    email: "owner.crestline@example.invalid",
    displayName: "Rohan Mehta (Synthetic Retail Owner)",
  },
  {
    id: SYNTHETIC_USER_IDS.retailManagerIndiranagar,
    email: "manager.indiranagar@example.invalid",
    displayName: "Kavya Shetty (Synthetic Store Manager)",
  },
  {
    id: SYNTHETIC_USER_IDS.retailAssociateIndiranagar,
    email: "associate.indiranagar@example.invalid",
    displayName: "Arjun Verma (Synthetic Store Associate)",
  },
  {
    id: SYNTHETIC_USER_IDS.retailAssociateKoramangala,
    email: "associate.koramangala@example.invalid",
    displayName: "Meera Iyer (Synthetic Store Associate)",
  },
  {
    id: SYNTHETIC_USER_IDS.distributorOwner,
    email: "owner.meridian@example.invalid",
    displayName: "Suresh Kulkarni (Synthetic Distributor Owner)",
  },
  {
    id: SYNTHETIC_USER_IDS.distributorManager,
    email: "manager.meridian@example.invalid",
    displayName: "Deepa Joshi (Synthetic Warehouse & Field Manager)",
  },
  {
    id: SYNTHETIC_USER_IDS.distributorWarehouseStaff,
    email: "warehouse.meridian@example.invalid",
    displayName: "Karthik Gowda (Synthetic Warehouse Operator)",
  },
  {
    id: SYNTHETIC_USER_IDS.distributorFieldRep,
    email: "fieldrep.meridian@example.invalid",
    displayName: "Nikhil Deshmukh (Synthetic Field Sales Rep)",
  },
];

export const SYNTHETIC_TENANTS: SyntheticTenantFixture[] = [
  // 1. Office business
  {
    id: SYNTHETIC_ORG_IDS.office,
    slug: "northstar-office",
    name: "Northstar Office Systems (Synthetic)",
    industryTemplate: "OFFICE",
    timezone: "Asia/Kolkata",
    currency: "INR",
    roundingRule: "HALF_UP",
    capabilities: {
      employee_portal: true,
      shifts: true,
      geofence: true,
      breaks: true,
      kiosk: false,
      field_sales: false,
      leave: true,
      expenses: false,
      payroll: true,
    },
    workplaces: [
      {
        id: "11111111-1111-4111-8111-000000000101",
        code: "HQ-BLR",
        name: "Bengaluru HQ Office",
        type: "OFFICE",
        timezone: "Asia/Kolkata",
        geofenceRadiusMeters: 50,
        latitude: 12.9716,
        longitude: 77.5946,
      },
    ],
    departments: [
      {
        id: "11111111-1111-4111-8111-000000000201",
        code: "ENG",
        name: "Engineering",
      },
      {
        id: "11111111-1111-4111-8111-000000000202",
        code: "OPS",
        name: "People & Operations",
      },
    ],
    memberships: [
      {
        id: "11111111-1111-4111-8111-000000000301",
        userId: SYNTHETIC_USER_IDS.officeOwner,
        role: "OWNER",
        workplaceId: null,
      },
      {
        id: "11111111-1111-4111-8111-000000000302",
        userId: SYNTHETIC_USER_IDS.officeManager,
        role: "MANAGER",
        workplaceId: "11111111-1111-4111-8111-000000000101",
      },
      {
        id: "11111111-1111-4111-8111-000000000303",
        userId: SYNTHETIC_USER_IDS.officeEmployee,
        role: "EMPLOYEE",
        workplaceId: "11111111-1111-4111-8111-000000000101",
      },
    ],
    employees: [
      {
        id: "11111111-1111-4111-8111-000000000401",
        userId: SYNTHETIC_USER_IDS.officeOwner,
        employeeCode: "NS-001",
        fullName: "Ananya Rao",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "11111111-1111-4111-8111-000000000101",
        departmentId: "11111111-1111-4111-8111-000000000202",
        managerEmployeeId: null,
        joinDate: "2024-01-15",
      },
      {
        id: "11111111-1111-4111-8111-000000000402",
        userId: SYNTHETIC_USER_IDS.officeManager,
        employeeCode: "NS-002",
        fullName: "Vikram Menon",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "11111111-1111-4111-8111-000000000101",
        departmentId: "11111111-1111-4111-8111-000000000201",
        managerEmployeeId: "11111111-1111-4111-8111-000000000401",
        joinDate: "2024-04-01",
      },
      {
        id: "11111111-1111-4111-8111-000000000403",
        userId: SYNTHETIC_USER_IDS.officeEmployee,
        employeeCode: "NS-003",
        fullName: "Priya Nair",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "11111111-1111-4111-8111-000000000101",
        departmentId: "11111111-1111-4111-8111-000000000201",
        managerEmployeeId: "11111111-1111-4111-8111-000000000402",
        joinDate: "2025-07-15",
      },
    ],
    devices: [],
  },

  // 2. Multi-branch retailer with connected + disconnected kiosk devices
  {
    id: SYNTHETIC_ORG_IDS.retail,
    slug: "crestline-retail",
    name: "Crestline Retail Group (Synthetic)",
    industryTemplate: "RETAIL",
    timezone: "Asia/Kolkata",
    currency: "INR",
    roundingRule: "HALF_UP",
    capabilities: {
      employee_portal: true,
      shifts: true,
      geofence: true,
      breaks: true,
      kiosk: true,
      field_sales: false,
      leave: true,
      expenses: false,
      payroll: true,
    },
    workplaces: [
      {
        id: "22222222-2222-4222-8222-000000000101",
        code: "STORE-IND",
        name: "Indiranagar Branch",
        type: "RETAIL_BRANCH",
        timezone: "Asia/Kolkata",
        geofenceRadiusMeters: 50,
        latitude: 12.9784,
        longitude: 77.6408,
      },
      {
        id: "22222222-2222-4222-8222-000000000102",
        code: "STORE-KOR",
        name: "Koramangala Branch",
        type: "RETAIL_BRANCH",
        timezone: "Asia/Kolkata",
        geofenceRadiusMeters: 50,
        latitude: 12.9352,
        longitude: 77.6245,
      },
    ],
    departments: [
      {
        id: "22222222-2222-4222-8222-000000000201",
        code: "MGMT",
        name: "Store Management",
      },
      {
        id: "22222222-2222-4222-8222-000000000202",
        code: "SALES",
        name: "Store Floor Sales",
      },
    ],
    memberships: [
      {
        id: "22222222-2222-4222-8222-000000000301",
        userId: SYNTHETIC_USER_IDS.retailOwner,
        role: "OWNER",
        workplaceId: null,
      },
      // Dual-organization membership fixture for Phase 2 org-switching tests
      {
        id: "22222222-2222-4222-8222-000000000305",
        userId: SYNTHETIC_USER_IDS.officeOwner,
        role: "ADMIN",
        workplaceId: null,
      },
      {
        id: "22222222-2222-4222-8222-000000000302",
        userId: SYNTHETIC_USER_IDS.retailManagerIndiranagar,
        role: "MANAGER",
        workplaceId: "22222222-2222-4222-8222-000000000101",
      },
      {
        id: "22222222-2222-4222-8222-000000000303",
        userId: SYNTHETIC_USER_IDS.retailAssociateIndiranagar,
        role: "EMPLOYEE",
        workplaceId: "22222222-2222-4222-8222-000000000101",
      },
      {
        id: "22222222-2222-4222-8222-000000000304",
        userId: SYNTHETIC_USER_IDS.retailAssociateKoramangala,
        role: "EMPLOYEE",
        workplaceId: "22222222-2222-4222-8222-000000000102",
      },
    ],
    employees: [
      {
        id: "22222222-2222-4222-8222-000000000401",
        userId: SYNTHETIC_USER_IDS.retailOwner,
        employeeCode: "CR-001",
        fullName: "Rohan Mehta",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "22222222-2222-4222-8222-000000000101",
        departmentId: "22222222-2222-4222-8222-000000000201",
        managerEmployeeId: null,
        joinDate: "2023-10-01",
      },
      {
        id: "22222222-2222-4222-8222-000000000402",
        userId: SYNTHETIC_USER_IDS.retailManagerIndiranagar,
        employeeCode: "CR-002",
        fullName: "Kavya Shetty",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "22222222-2222-4222-8222-000000000101",
        departmentId: "22222222-2222-4222-8222-000000000201",
        managerEmployeeId: "22222222-2222-4222-8222-000000000401",
        joinDate: "2024-02-01",
      },
      {
        id: "22222222-2222-4222-8222-000000000403",
        userId: SYNTHETIC_USER_IDS.retailAssociateIndiranagar,
        employeeCode: "CR-003",
        fullName: "Arjun Verma",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "22222222-2222-4222-8222-000000000101",
        departmentId: "22222222-2222-4222-8222-000000000202",
        managerEmployeeId: "22222222-2222-4222-8222-000000000402",
        joinDate: "2025-01-10",
      },
      {
        id: "22222222-2222-4222-8222-000000000404",
        userId: SYNTHETIC_USER_IDS.retailAssociateKoramangala,
        employeeCode: "CR-004",
        fullName: "Meera Iyer",
        employmentType: "PART_TIME",
        primaryWorkplaceId: "22222222-2222-4222-8222-000000000102",
        departmentId: "22222222-2222-4222-8222-000000000202",
        managerEmployeeId: "22222222-2222-4222-8222-000000000401",
        joinDate: "2025-03-01",
      },
    ],
    devices: [
      {
        id: "22222222-2222-4222-8222-000000000501",
        workplaceId: "22222222-2222-4222-8222-000000000101",
        deviceCode: "KIOSK-IND-01",
        label: "Indiranagar Front Counter Kiosk",
        type: "KIOSK",
        status: "CONNECTED",
        lastHeartbeatAt: "2026-12-29T08:00:00.000Z",
      },
      // Canonical disconnected kiosk test fixture (Phase 8 offline capture & sync)
      {
        id: "22222222-2222-4222-8222-000000000502",
        workplaceId: "22222222-2222-4222-8222-000000000102",
        deviceCode: "KIOSK-KOR-01",
        label: "Koramangala Counter Kiosk (Disconnected Fixture)",
        type: "KIOSK",
        status: "DISCONNECTED",
        lastHeartbeatAt: null,
      },
    ],
  },

  // 3. Distributor with warehouse operations + field sales reps
  {
    id: SYNTHETIC_ORG_IDS.distributor,
    slug: "meridian-distribution",
    name: "Meridian Distribution & Field (Synthetic)",
    industryTemplate: "WAREHOUSE_DISTRIBUTION",
    timezone: "Asia/Kolkata",
    currency: "INR",
    roundingRule: "HALF_UP",
    capabilities: {
      employee_portal: true,
      shifts: true,
      geofence: true,
      breaks: true,
      kiosk: true,
      field_sales: true,
      leave: true,
      expenses: true,
      payroll: true,
    },
    workplaces: [
      {
        id: "33333333-3333-4333-8333-000000000101",
        code: "WH-PEENYA",
        name: "Peenya Central Warehouse",
        type: "WAREHOUSE",
        timezone: "Asia/Kolkata",
        geofenceRadiusMeters: 100,
        latitude: 13.0285,
        longitude: 77.5197,
      },
      {
        id: "33333333-3333-4333-8333-000000000102",
        code: "TERR-SOUTH",
        name: "Bengaluru South Sales Territory",
        type: "FIELD_TERRITORY",
        timezone: "Asia/Kolkata",
        geofenceRadiusMeters: 250,
        latitude: 12.9141,
        longitude: 77.6101,
      },
      {
        id: "33333333-3333-4333-8333-000000000103",
        code: "CUST-METRO-01",
        name: "Metro Mart South (Customer Site)",
        type: "CUSTOMER_SITE",
        timezone: "Asia/Kolkata",
        geofenceRadiusMeters: 75,
        latitude: 12.9166,
        longitude: 77.6101,
      },
    ],
    departments: [
      {
        id: "33333333-3333-4333-8333-000000000201",
        code: "WH",
        name: "Warehouse Operations",
      },
      {
        id: "33333333-3333-4333-8333-000000000202",
        code: "FIELD",
        name: "Field Sales",
      },
    ],
    memberships: [
      {
        id: "33333333-3333-4333-8333-000000000301",
        userId: SYNTHETIC_USER_IDS.distributorOwner,
        role: "OWNER",
        workplaceId: null,
      },
      {
        id: "33333333-3333-4333-8333-000000000302",
        userId: SYNTHETIC_USER_IDS.distributorManager,
        role: "MANAGER",
        workplaceId: "33333333-3333-4333-8333-000000000101",
      },
      {
        id: "33333333-3333-4333-8333-000000000303",
        userId: SYNTHETIC_USER_IDS.distributorWarehouseStaff,
        role: "EMPLOYEE",
        workplaceId: "33333333-3333-4333-8333-000000000101",
      },
      {
        id: "33333333-3333-4333-8333-000000000304",
        userId: SYNTHETIC_USER_IDS.distributorFieldRep,
        role: "FIELD_REP",
        workplaceId: "33333333-3333-4333-8333-000000000102",
      },
    ],
    employees: [
      {
        id: "33333333-3333-4333-8333-000000000401",
        userId: SYNTHETIC_USER_IDS.distributorOwner,
        employeeCode: "MD-001",
        fullName: "Suresh Kulkarni",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "33333333-3333-4333-8333-000000000101",
        departmentId: "33333333-3333-4333-8333-000000000201",
        managerEmployeeId: null,
        joinDate: "2023-06-01",
      },
      {
        id: "33333333-3333-4333-8333-000000000402",
        userId: SYNTHETIC_USER_IDS.distributorManager,
        employeeCode: "MD-002",
        fullName: "Deepa Joshi",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "33333333-3333-4333-8333-000000000101",
        departmentId: "33333333-3333-4333-8333-000000000201",
        managerEmployeeId: "33333333-3333-4333-8333-000000000401",
        joinDate: "2024-01-10",
      },
      {
        id: "33333333-3333-4333-8333-000000000403",
        userId: SYNTHETIC_USER_IDS.distributorWarehouseStaff,
        employeeCode: "MD-003",
        fullName: "Karthik Gowda",
        employmentType: "FULL_TIME",
        primaryWorkplaceId: "33333333-3333-4333-8333-000000000101",
        departmentId: "33333333-3333-4333-8333-000000000201",
        managerEmployeeId: "33333333-3333-4333-8333-000000000402",
        joinDate: "2024-08-15",
      },
      {
        id: "33333333-3333-4333-8333-000000000404",
        userId: SYNTHETIC_USER_IDS.distributorFieldRep,
        employeeCode: "MD-004",
        fullName: "Nikhil Deshmukh",
        employmentType: "FIELD",
        primaryWorkplaceId: "33333333-3333-4333-8333-000000000102",
        departmentId: "33333333-3333-4333-8333-000000000202",
        managerEmployeeId: "33333333-3333-4333-8333-000000000402",
        joinDate: "2025-02-01",
      },
    ],
    devices: [
      {
        id: "33333333-3333-4333-8333-000000000501",
        workplaceId: "33333333-3333-4333-8333-000000000101",
        deviceCode: "KIOSK-WH-01",
        label: "Peenya Gate Kiosk",
        type: "KIOSK",
        status: "CONNECTED",
        lastHeartbeatAt: "2026-12-29T08:00:00.000Z",
      },
    ],
  },
];

/** Canonical Phase 1 test accounts summary for quick lookup in tests & documentation. */
export const CANONICAL_TEST_ACCOUNTS = {
  owner: {
    userId: SYNTHETIC_USER_IDS.officeOwner,
    email: "owner.northstar@example.invalid",
    organizationId: SYNTHETIC_ORG_IDS.office,
    role: "OWNER",
  },
  manager: {
    userId: SYNTHETIC_USER_IDS.retailManagerIndiranagar,
    email: "manager.indiranagar@example.invalid",
    organizationId: SYNTHETIC_ORG_IDS.retail,
    role: "MANAGER",
    scopedWorkplaceId: "22222222-2222-4222-8222-000000000101",
  },
  employee: {
    userId: SYNTHETIC_USER_IDS.officeEmployee,
    email: "employee.northstar@example.invalid",
    organizationId: SYNTHETIC_ORG_IDS.office,
    role: "EMPLOYEE",
  },
  disconnectedKiosk: {
    deviceId: "22222222-2222-4222-8222-000000000502",
    deviceCode: "KIOSK-KOR-01",
    organizationId: SYNTHETIC_ORG_IDS.retail,
    workplaceId: "22222222-2222-4222-8222-000000000102",
    status: "DISCONNECTED",
  },
} as const;
