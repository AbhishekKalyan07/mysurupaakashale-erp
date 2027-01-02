import type { EmployeeSalaryProfile, AttendanceRecord } from "@/shared/types";
import { DEFAULT_PAYROLL_CONFIG } from "@/shared/types";
import { toPaise, fromPaise } from "@/shared/utils/currency";

export interface PayrollConfig {
  standardWorkingDays: number;
  standardWorkingHours: number;
  taxPercentage: number;
  leaveDeductionMultiplier: number;
}

export function calculatePayroll(
  profile: EmployeeSalaryProfile | null | undefined,
  attendanceRecords: AttendanceRecord[],
  config: PayrollConfig,
) {
  // Use configured basicSalary if it exists and is >= 0, otherwise fallback to 0.
  // Same for overtimeRate.
  const basic = profile?.basicSalary ?? 0;
  const otRate = profile?.overtimeRate ?? DEFAULT_PAYROLL_CONFIG.defaultOvertimeRate;

  const {
    standardWorkingDays,
    standardWorkingHours,
    taxPercentage,
    leaveDeductionMultiplier,
  } = config;

  const presentDays = attendanceRecords.filter(
    (a) => a.status === "present",
  ).length;
  const halfDays = attendanceRecords.filter(
    (a) => a.status === "half_day",
  ).length;
  const totalWorkingDays = presentDays + halfDays * 0.5;

  let overtimeHours = 0;
  attendanceRecords.forEach((a) => {
    if (a.totalWorkingHours > standardWorkingHours) {
      overtimeHours += a.totalWorkingHours - standardWorkingHours;
    }
  });

  const overtimeBonus = overtimeHours * otRate;

  // Deductions: guard against non-positive standardWorkingDays to avoid Infinity/NaN.
  const hasValidWorkingDays =
    Number.isFinite(standardWorkingDays) && standardWorkingDays > 0;
  const dailyWage = hasValidWorkingDays ? basic / standardWorkingDays : 0;
  let leaveDeduction = 0;
  if (hasValidWorkingDays && totalWorkingDays < standardWorkingDays) {
    const daysShort = standardWorkingDays - totalWorkingDays;
    leaveDeduction = daysShort * dailyWage * leaveDeductionMultiplier;
  }

  const cleanBasic = fromPaise(toPaise(basic));
  const cleanOvertimeBonus = fromPaise(toPaise(overtimeBonus));
  const cleanLeaveDeduction = fromPaise(toPaise(leaveDeduction));
  const grossPaise = toPaise(cleanBasic) + toPaise(cleanOvertimeBonus);
  const taxableGrossPaise = Math.max(0, grossPaise - toPaise(cleanLeaveDeduction));
  const taxDeductionPaise = Math.round(taxableGrossPaise * (taxPercentage / 100));
  const totalDeductionsPaise = toPaise(cleanLeaveDeduction) + taxDeductionPaise;
  const netPaise = Math.max(0, grossPaise - totalDeductionsPaise);

  return {
    basicSalary: cleanBasic,
    workingDays: totalWorkingDays,
    presentDays,
    overtimeHours,
    overtimeRate: otRate,
    bonus: cleanOvertimeBonus,
    deductions: fromPaise(totalDeductionsPaise),
    taxDeduction: fromPaise(taxDeductionPaise),
    leaveDeduction: cleanLeaveDeduction,
    grossSalary: fromPaise(grossPaise),
    netSalary: fromPaise(netPaise),
  };
}
