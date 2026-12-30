import {
  formatHalfDayLabel,
  formatLeaveDays,
} from "@/modules/leave/calculator";
import { getCapabilityMap } from "@/modules/organizations/capabilities";
import type { PrismaClient } from "@prisma/client";
import { withTenantContext } from "@/server/tenant";

export interface OverviewBranch {
  id: string;
  name: string;
  code: string;
  timezone: string;
  geofenceRadiusMeters: number;
  scheduledCount: number;
  workingCount: number;
  onBreakCount: number;
  onLeaveCount: number;
  waitingCount: number;
  holidayName: string | null;
}

export interface OverviewStaffRow {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  workplaceId: string;
  workplaceName: string;
  shiftName: string;
  startTimeLocal: string | null;
  endTimeLocal: string | null;
  startMinutes: number | null;
  endMinutes: number | null;
  crossesMidnight: boolean;
  state: "WORKING" | "ON_BREAK" | "SCHEDULED" | "ON_LEAVE" | "COMPLETE" | "OFF";
  clockInLabel: string | null;
  clockOutLabel: string | null;
  leaveOverlap: {
    id: string;
    label: string;
    status: string;
    startMinutes: number | null;
    endMinutes: number | null;
  } | null;
  exceptionCount: number;
  exceptionLabel: string | null;
  linkedApprovalId: string | null;
}

export interface OverviewApproval {
  id: string;
  recordId: string;
  kind: "leave" | "attendance";
  workplaceId: string;
  workplaceName: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  status: string;
  isPending: boolean;
  title: string;
  summary: string;
  impactLine: string;
  isShortStaffed: boolean;
  dateIso: string;
  dateLabel: string;
  anchorHour: number | null;
  anchorTimeLabel: string | null;
  windowLabel: string;
  reason: string;
  balanceLabel: string | null;
  usesLabel: string | null;
  decisionNote: string | null;
  reviewedByName: string | null;
  punchSummary: string | null;
  availableStaffNames: string[];
  onLeaveStaffNames: string[];
  requiredStaffCount: number;
}

export interface OverviewHoliday {
  id: string;
  name: string;
  dateIso: string;
  dayLabel: string;
  monthLabel: string;
  workplaceName: string | null;
}

export interface OverviewUpcomingLeave {
  id: string;
  employeeName: string;
  employeeCode: string;
  workplaceName: string;
  leaveTypeName: string;
  dateLabel: string;
  status: string;
}

export interface OwnerOverviewData {
  organizationId: string;
  organizationName: string;
  workplaceScopedName: string | null;
  isManager: boolean;
  todayIso: string;
  dateShort: string;
  dateLong: string;
  currentTimeMinutes: number;
  currentTimeLabel: string;
  timezone: string;
  totalActiveStaff: number;
  branches: OverviewBranch[];
  staffRows: OverviewStaffRow[];
  approvals: OverviewApproval[];
  upcomingHolidays: OverviewHoliday[];
  upcomingLeaves: OverviewUpcomingLeave[];
  enabledCapabilities: string[];
}

const REVIEW_TYPE_LABELS: Record<string, string> = {
  MISSED_CLOCK_IN: "Missed clock-in",
  MISSED_CLOCK_OUT: "Missed clock-out",
  LOCATION_REVIEW: "Location check",
  UNSCHEDULED_PUNCH: "Unscheduled punch",
  BREAK_CORRECTION: "Break adjustment",
  OVERTIME_APPROVAL: "Overtime request",
};

const LEAVE_STATUS_LABELS: Record<string, string> = {
  PENDING: "Awaiting approval",
  APPROVED: "Approved",
  REJECTED: "Declined",
  WITHDRAWN: "Withdrawn",
  CANCEL_REQUESTED: "Cancellation pending",
  CANCELLED: "Cancelled",
};

function parseHm(hm: string | null): number | null {
  if (!hm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function addDaysIso(baseIso: string, delta: number): string {
  const d = new Date(`${baseIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function getLocalClockMinutes(tz: string): { minutes: number; label: string } {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? "12");
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    return {
      minutes: h * 60 + m,
      label: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
    };
  } catch {
    return { minutes: 12 * 60, label: "12:00" };
  }
}

export async function loadOwnerOverview(
  prisma: PrismaClient,
  params: {
    organizationId: string;
    organizationName: string;
    role: string;
    workplaceId: string | null;
    workplaceName: string | null;
  },
): Promise<OwnerOverviewData> {
  const { organizationId, organizationName, role, workplaceId, workplaceName } =
    params;
  const isManager = role === "MANAGER";
  const todayIso = new Date().toISOString().slice(0, 10);
  const todayDate = new Date(`${todayIso}T00:00:00.000Z`);
  const windowEndDate = new Date(`${addDaysIso(todayIso, 7)}T00:00:00.000Z`);
  const dateShort = todayDate.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const dateLong = todayDate.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const capMap = await getCapabilityMap(prisma, organizationId);
  const enabledCapabilities = Object.entries(capMap)
    .filter(([, enabled]) => enabled)
    .map(([k]) => k);

  const data = await withTenantContext(prisma, organizationId, async (tx) => {
    const wpFilter = isManager && workplaceId ? { workplaceId } : {};

    const [
      workplaces,
      totalActiveStaff,
      sessionsToday,
      assignmentsWindow,
      holidaysToday,
      upcomingHolidayRows,
      leaveRequests,
      attendanceReviews,
      ledgerAgg,
    ] = await Promise.all([
      tx.workplace.findMany({
        where: {
          organizationId,
          isActive: true,
          ...(isManager && workplaceId ? { id: workplaceId } : {}),
        },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          code: true,
          timezone: true,
          geofenceRadiusMeters: true,
        },
      }),
      tx.employee.count({
        where: {
          organizationId,
          status: "ACTIVE",
          ...(isManager && workplaceId ? { primaryWorkplaceId: workplaceId } : {}),
        },
      }),
      tx.attendanceSession.findMany({
        where: { organizationId, workDate: todayDate, ...wpFilter },
        select: {
          id: true,
          employeeId: true,
          workplaceId: true,
          status: true,
          clockInAt: true,
          clockOutAt: true,
          employee: { select: { fullName: true, employeeCode: true } },
          workplace: { select: { name: true } },
          breakEvents: {
            orderBy: { occurredAt: "desc" },
            take: 1,
            select: { eventType: true },
          },
        },
      }),
      tx.shiftAssignment.findMany({
        where: {
          organizationId,
          workDate: { gte: todayDate, lte: windowEndDate },
          roster: { status: "PUBLISHED" },
          ...wpFilter,
        },
        select: {
          id: true,
          employeeId: true,
          workplaceId: true,
          workDate: true,
          kind: true,
          shiftName: true,
          startTimeLocal: true,
          endTimeLocal: true,
          crossesMidnight: true,
          employee: { select: { fullName: true, employeeCode: true } },
          workplace: { select: { name: true } },
          shiftTemplate: { select: { minimumHeadcount: true } },
        },
      }),
      tx.branchHoliday.findMany({
        where: { organizationId, holidayDate: todayDate },
        select: { workplaceId: true, name: true },
      }),
      tx.branchHoliday.findMany({
        where: { organizationId, holidayDate: { gte: todayDate } },
        orderBy: { holidayDate: "asc" },
        take: 4,
        select: {
          id: true,
          name: true,
          holidayDate: true,
          workplace: { select: { name: true } },
        },
      }),
      tx.leaveRequest.findMany({
        where: { organizationId, ...wpFilter },
        orderBy: [{ createdAt: "desc" }],
        take: 12,
        select: {
          id: true,
          employeeId: true,
          workplaceId: true,
          leaveTypeId: true,
          status: true,
          startDate: true,
          endDate: true,
          halfDaySession: true,
          totalHundredths: true,
          reason: true,
          decisionNote: true,
          employee: { select: { fullName: true, employeeCode: true } },
          workplace: { select: { name: true } },
          leaveType: { select: { name: true, isPaid: true } },
          reviewedBy: { select: { displayName: true } },
        },
      }),
      tx.attendanceReviewRequest.findMany({
        where: { organizationId, ...wpFilter },
        orderBy: [{ createdAt: "desc" }],
        take: 10,
        select: {
          id: true,
          employeeId: true,
          workplaceId: true,
          requestType: true,
          workDate: true,
          status: true,
          requestedMinutes: true,
          employeeNote: true,
          decisionNote: true,
          employee: { select: { fullName: true, employeeCode: true } },
          workplace: { select: { name: true } },
          reviewedBy: { select: { displayName: true } },
          punchEvent: {
            select: {
              direction: true,
              punchedAt: true,
              distanceMeters: true,
              accuracyMeters: true,
            },
          },
        },
      }),
      tx.leaveLedgerEntry.groupBy({
        by: ["employeeId", "leaveTypeId"],
        where: { organizationId },
        _sum: { deltaHundredths: true },
      }),
    ]);

    const balanceMap = new Map<string, number>();
    for (const row of ledgerAgg) {
      balanceMap.set(
        `${row.employeeId}::${row.leaveTypeId}`,
        row._sum.deltaHundredths ?? 0,
      );
    }

    const tz = workplaces[0]?.timezone ?? "Asia/Kolkata";
    const clock = getLocalClockMinutes(tz);

    const todayAssignments = assignmentsWindow.filter(
      (a) => a.workDate.toISOString().slice(0, 10) === todayIso,
    );
    const approvedLeaves = leaveRequests.filter((l) => l.status === "APPROVED");

    // Build approvals first so staff rows can link to real exceptions/requests
    const approvals: OverviewApproval[] = [];
    for (const r of leaveRequests) {
      const sIso = r.startDate.toISOString().slice(0, 10);
      const eIso = r.endDate.toISOString().slice(0, 10);
      const dayShifts = assignmentsWindow.filter(
        (a) =>
          a.kind === "SHIFT" &&
          a.workplaceId === r.workplaceId &&
          a.workDate.toISOString().slice(0, 10) === sIso,
      );
      const empShift = dayShifts.find((d) => d.employeeId === r.employeeId);
      const scheduledIds = new Set(dayShifts.map((d) => d.employeeId));
      const onLeaveOthers = approvedLeaves
        .filter(
          (l) =>
            l.workplaceId === r.workplaceId &&
            l.employeeId !== r.employeeId &&
            l.startDate.toISOString().slice(0, 10) <= sIso &&
            l.endDate.toISOString().slice(0, 10) >= sIso,
        )
        .map((l) => l.employee.fullName);
      const availableNames = dayShifts
        .filter(
          (d) =>
            d.employeeId !== r.employeeId &&
            !onLeaveOthers.includes(d.employee.fullName),
        )
        .map((d) => d.employee.fullName);
      const uniqueAvailable = Array.from(new Set(availableNames));
      const required = Math.max(
        ...dayShifts.map((d) => d.shiftTemplate?.minimumHeadcount ?? 0),
        0,
      );
      const isShortStaffed =
        scheduledIds.size > 0 && required > 0 && uniqueAvailable.length < required;
      const isPending =
        r.status === "PENDING" || r.status === "CANCEL_REQUESTED";

      const shortDate = new Date(`${sIso}T00:00:00.000Z`).toLocaleDateString(
        "en-IN",
        { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" },
      );
      const sessionPhrase =
        r.halfDaySession === "FIRST_HALF"
          ? "morning off"
          : r.halfDaySession === "SECOND_HALF"
            ? "afternoon off"
            : `${formatLeaveDays(r.totalHundredths)} off`;

      const shiftStartMin = parseHm(empShift?.startTimeLocal ?? null);
      const anchorHour =
        r.halfDaySession === "SECOND_HALF"
          ? 13
          : shiftStartMin !== null
            ? Math.floor(shiftStartMin / 60)
            : 9;

      approvals.push({
        id: `leave-${r.id}`,
        recordId: r.id,
        kind: "leave",
        workplaceId: r.workplaceId,
        workplaceName: r.workplace.name,
        employeeId: r.employeeId,
        employeeName: r.employee.fullName,
        employeeCode: r.employee.employeeCode,
        status: LEAVE_STATUS_LABELS[r.status] ?? r.status,
        isPending,
        title: `${r.employee.fullName} · ${sessionPhrase}`,
        summary: `${r.leaveType.name} · ${formatHalfDayLabel(r.halfDaySession)}`,
        impactLine:
          scheduledIds.size > 0
            ? `${uniqueAvailable.length} of ${scheduledIds.size} staff available${r.status === "APPROVED" ? "" : " if approved"}`
            : `${formatLeaveDays(r.totalHundredths)} · ${r.leaveType.name}`,
        isShortStaffed,
        dateIso: sIso,
        dateLabel: sIso === eIso ? shortDate : `${sIso} to ${eIso}`,
        anchorHour,
        anchorTimeLabel:
          r.halfDaySession === "SECOND_HALF"
            ? "13:00–17:00"
            : empShift?.startTimeLocal && empShift?.endTimeLocal
              ? `${empShift.startTimeLocal}–${empShift.endTimeLocal}`
              : null,
        windowLabel: `${r.leaveType.name} · ${formatLeaveDays(r.totalHundredths)} · ${formatHalfDayLabel(r.halfDaySession)}`,
        reason: r.reason,
        balanceLabel: r.leaveType.isPaid
          ? formatLeaveDays(
              balanceMap.get(`${r.employeeId}::${r.leaveTypeId}`) ?? 0,
            )
          : "Unpaid",
        usesLabel: r.leaveType.isPaid
          ? r.status === "APPROVED"
            ? `Used ${formatLeaveDays(r.totalHundredths)}`
            : `Uses ${formatLeaveDays(r.totalHundredths)} if approved`
          : "Tracked for payroll",
        decisionNote: r.decisionNote,
        reviewedByName: r.reviewedBy?.displayName ?? null,
        punchSummary: null,
        availableStaffNames: uniqueAvailable,
        onLeaveStaffNames: Array.from(new Set(onLeaveOthers)),
        requiredStaffCount: required,
      });
    }

    for (const r of attendanceReviews) {
      const wIso = r.workDate.toISOString().slice(0, 10);
      const label = REVIEW_TYPE_LABELS[r.requestType] ?? "Attendance review";
      approvals.push({
        id: `att-${r.id}`,
        recordId: r.id,
        kind: "attendance",
        workplaceId: r.workplaceId,
        workplaceName: r.workplace.name,
        employeeId: r.employeeId,
        employeeName: r.employee.fullName,
        employeeCode: r.employee.employeeCode,
        status:
          r.status === "APPROVED"
            ? "Approved"
            : r.status === "REJECTED"
              ? "Declined"
              : "Waiting for review",
        isPending: r.status === "PENDING",
        title: `${r.employee.fullName} · ${label}`,
        summary:
          r.requestedMinutes !== null
            ? `${r.requestedMinutes} min requested`
            : "Punch & location check",
        impactLine: r.employeeNote,
        isShortStaffed: false,
        dateIso: wIso,
        dateLabel: wIso,
        anchorHour: r.punchEvent ? r.punchEvent.punchedAt.getHours() : 12,
        anchorTimeLabel: r.punchEvent
          ? r.punchEvent.punchedAt.toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })
          : null,
        windowLabel: `${label} · Work date ${wIso}`,
        reason: r.employeeNote,
        balanceLabel: null,
        usesLabel: null,
        decisionNote: r.decisionNote,
        reviewedByName: r.reviewedBy?.displayName ?? null,
        punchSummary: r.punchEvent
          ? `${r.punchEvent.direction === "CLOCK_IN" ? "Clock in" : "Clock out"} · ${r.punchEvent.punchedAt.toLocaleString(
              [],
              { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
            )}${r.punchEvent.distanceMeters !== null ? ` · ${r.punchEvent.distanceMeters} m` : ""}${r.punchEvent.accuracyMeters !== null ? ` (±${Math.round(r.punchEvent.accuracyMeters)} m)` : ""}`
          : null,
        availableStaffNames: [],
        onLeaveStaffNames: [],
        requiredStaffCount: 0,
      });
    }

    approvals.sort((a, b) => Number(b.isPending) - Number(a.isPending));

    // Build staff rows for today (published assignments + unscheduled sessions)
    const sessionByEmp = new Map(sessionsToday.map((s) => [s.employeeId, s]));
    const staffRows: OverviewStaffRow[] = [];
    const seen = new Set<string>();

    const formatClock = (d: Date | null) =>
      d
        ? d.toLocaleTimeString("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
            timeZone: tz,
          })
        : null;

    for (const a of todayAssignments) {
      seen.add(a.employeeId);
      const sess = sessionByEmp.get(a.employeeId);
      const onBreak = Boolean(sess && sess.breakEvents[0]?.eventType === "BREAK_START");
      const leaveHit = leaveRequests.find(
        (l) =>
          (l.status === "APPROVED" || l.status === "PENDING") &&
          l.employeeId === a.employeeId &&
          l.startDate.toISOString().slice(0, 10) <= todayIso &&
          l.endDate.toISOString().slice(0, 10) >= todayIso,
      );
      const empPending = approvals.filter(
        (ap) => ap.employeeId === a.employeeId && ap.isPending,
      );
      const linked =
        empPending[0] ??
        approvals.find((ap) => ap.employeeId === a.employeeId) ??
        null;

      const sMin = parseHm(a.startTimeLocal);
      const eMinRaw = parseHm(a.endTimeLocal);
      const eMin =
        sMin !== null && eMinRaw !== null
          ? a.crossesMidnight || eMinRaw <= sMin
            ? eMinRaw + 1440
            : eMinRaw
          : null;

      let leaveOverlap: OverviewStaffRow["leaveOverlap"] = null;
      if (leaveHit && sMin !== null && eMin !== null) {
        const mid = Math.round((sMin + eMin) / 2);
        leaveOverlap = {
          id: leaveHit.id,
          label: `${leaveHit.leaveType.name} (${leaveHit.status === "APPROVED" ? "Approved" : "Pending"})`,
          status: leaveHit.status,
          startMinutes: leaveHit.halfDaySession === "SECOND_HALF" ? mid : sMin,
          endMinutes: leaveHit.halfDaySession === "FIRST_HALF" ? mid : eMin,
        };
      } else if (leaveHit) {
        leaveOverlap = {
          id: leaveHit.id,
          label: leaveHit.leaveType.name,
          status: leaveHit.status,
          startMinutes: null,
          endMinutes: null,
        };
      }

      const state: OverviewStaffRow["state"] =
        a.kind === "WEEKLY_OFF"
          ? "OFF"
          : onBreak
            ? "ON_BREAK"
            : sess?.status === "OPEN"
              ? "WORKING"
              : sess?.status === "CLOSED"
                ? "COMPLETE"
                : leaveHit?.status === "APPROVED" && leaveHit.halfDaySession === "FULL_DAY"
                  ? "ON_LEAVE"
                  : "SCHEDULED";

      staffRows.push({
        id: a.id,
        employeeId: a.employeeId,
        employeeName: a.employee.fullName,
        employeeCode: a.employee.employeeCode,
        workplaceId: a.workplaceId,
        workplaceName: a.workplace.name,
        shiftName: a.kind === "WEEKLY_OFF" ? "Day off" : (a.shiftName ?? "Shift"),
        startTimeLocal: a.startTimeLocal,
        endTimeLocal: a.endTimeLocal,
        startMinutes: sMin,
        endMinutes: eMin,
        crossesMidnight: a.crossesMidnight,
        state,
        clockInLabel: formatClock(sess?.clockInAt ?? null),
        clockOutLabel: formatClock(sess?.clockOutAt ?? null),
        leaveOverlap,
        exceptionCount: empPending.length,
        exceptionLabel: empPending[0]?.title ?? null,
        linkedApprovalId: linked?.id ?? null,
      });
    }

    for (const sess of sessionsToday) {
      if (seen.has(sess.employeeId)) continue;
      const onBreak = sess.breakEvents[0]?.eventType === "BREAK_START";
      const empPending = approvals.filter(
        (ap) => ap.employeeId === sess.employeeId && ap.isPending,
      );
      const linked =
        empPending[0] ??
        approvals.find((ap) => ap.employeeId === sess.employeeId) ??
        null;
      staffRows.push({
        id: `sess-${sess.id}`,
        employeeId: sess.employeeId,
        employeeName: sess.employee.fullName,
        employeeCode: sess.employee.employeeCode,
        workplaceId: sess.workplaceId,
        workplaceName: sess.workplace.name,
        shiftName: "Walk-in / unscheduled",
        startTimeLocal: formatClock(sess.clockInAt),
        endTimeLocal: formatClock(sess.clockOutAt),
        startMinutes: parseHm(formatClock(sess.clockInAt)),
        endMinutes: sess.clockOutAt
          ? parseHm(formatClock(sess.clockOutAt))
          : Math.min((parseHm(formatClock(sess.clockInAt)) ?? 720) + 120, 1440),
        crossesMidnight: false,
        state: onBreak
          ? "ON_BREAK"
          : sess.status === "OPEN"
            ? "WORKING"
            : "COMPLETE",
        clockInLabel: formatClock(sess.clockInAt),
        clockOutLabel: formatClock(sess.clockOutAt),
        leaveOverlap: null,
        exceptionCount: empPending.length,
        exceptionLabel: empPending[0]?.title ?? null,
        linkedApprovalId: linked?.id ?? null,
      });
    }

    const branches: OverviewBranch[] = workplaces.map((wp) => {
      const wpRows = staffRows.filter((r) => r.workplaceId === wp.id);
      const hol = holidaysToday.find(
        (h) => h.workplaceId === null || h.workplaceId === wp.id,
      );
      return {
        ...wp,
        scheduledCount: wpRows.filter((r) => r.state !== "OFF").length,
        workingCount: wpRows.filter((r) => r.state === "WORKING").length,
        onBreakCount: wpRows.filter((r) => r.state === "ON_BREAK").length,
        onLeaveCount: wpRows.filter(
          (r) => r.state === "ON_LEAVE" || r.leaveOverlap?.status === "APPROVED",
        ).length,
        waitingCount: approvals.filter(
          (a) => a.workplaceId === wp.id && a.isPending,
        ).length,
        holidayName: hol?.name ?? null,
      };
    });

    const upcomingHolidays: OverviewHoliday[] = upcomingHolidayRows.map((h) => ({
      id: h.id,
      name: h.name,
      dateIso: h.holidayDate.toISOString().slice(0, 10),
      dayLabel: h.holidayDate.toLocaleDateString("en-IN", { day: "numeric", timeZone: "UTC" }),
      monthLabel: h.holidayDate.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }).toUpperCase(),
      workplaceName: h.workplace?.name ?? null,
    }));

    const upcomingLeaves: OverviewUpcomingLeave[] = leaveRequests
      .filter(
        (l) =>
          (l.status === "APPROVED" || l.status === "PENDING") &&
          l.endDate.toISOString().slice(0, 10) >= todayIso,
      )
      .slice(0, 4)
      .map((l) => {
        const s = l.startDate.toISOString().slice(0, 10);
        const e = l.endDate.toISOString().slice(0, 10);
        return {
          id: l.id,
          employeeName: l.employee.fullName,
          employeeCode: l.employee.employeeCode,
          workplaceName: l.workplace.name,
          leaveTypeName: l.leaveType.name,
          dateLabel:
            s === e
              ? new Date(`${s}T00:00:00.000Z`).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                  timeZone: "UTC",
                })
              : `${new Date(`${s}T00:00:00.000Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })} – ${new Date(`${e}T00:00:00.000Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}`,
          status: l.status === "APPROVED" ? "Approved" : "Pending",
        };
      });

    return {
      totalActiveStaff,
      branches,
      staffRows,
      approvals,
      upcomingHolidays,
      upcomingLeaves,
      timezone: tz,
      currentTimeMinutes: clock.minutes,
      currentTimeLabel: clock.label,
    };
  });

  return {
    organizationId,
    organizationName,
    workplaceScopedName: workplaceName,
    isManager,
    todayIso,
    dateShort,
    dateLong,
    currentTimeMinutes: data.currentTimeMinutes,
    currentTimeLabel: data.currentTimeLabel,
    timezone: data.timezone,
    totalActiveStaff: data.totalActiveStaff,
    branches: data.branches,
    staffRows: data.staffRows,
    approvals: data.approvals,
    upcomingHolidays: data.upcomingHolidays,
    upcomingLeaves: data.upcomingLeaves,
    enabledCapabilities,
  };
}
