import { describe, it, expect } from "vitest";
import { calculatePayroll, type PayrollConfig } from "../payrollCalculator";
import type {
  EmployeeSalaryProfile,
  AttendanceRecord,
  AttendanceStatus,
} from "@/shared/types";
import { Timestamp } from "firebase/firestore";

const config: PayrollConfig = {
  standardWorkingDays: 22,
  standardWorkingHours: 8,
  taxPercentage: 0,
  leaveDeductionMultiplier: 1,
};

const createAttendance = (
  status: AttendanceStatus,
  hours: number = 8,
): AttendanceRecord => ({
  id: "test",
  staffId: "123",
  staffName: "Test",
  date: "2026-09-01",
  checkInTime: null,
  checkOutTime: null,
  totalWorkingHours: hours,
  status,
  notes: null,
  createdAt: Timestamp.now(),
  updatedAt: Timestamp.now(),
});

describe("calculatePayroll", () => {
  it("uses configured basicSalary of 30000 instead of 0 fallback", () => {
    const profile: EmployeeSalaryProfile = {
      id: "123",
      basicSalary: 30000,
      overtimeRate: 150,
      isActive: true,
      updatedAt: Timestamp.now(),
    };

    // Employee is absent all month (0 days present).
    // The deduction should be 30000 (22 days * (30000/22)), resulting in 0 net salary and 30000 deduction.
    // If it used 0 fallback, deduction would be 0.
    const result = calculatePayroll(profile, [], config);

    expect(result.basicSalary).toBe(30000);
    expect(result.leaveDeduction).toBeCloseTo(30000);
    expect(result.grossSalary).toBe(30000);
    expect(result.netSalary).toBe(0);
  });

  it("calculates overtime correctly using configured overtimeRate of 150", () => {
    const profile: EmployeeSalaryProfile = {
      id: "123",
      basicSalary: 30000,
      overtimeRate: 150,
      isActive: true,
      updatedAt: Timestamp.now(),
    };

    // Employee worked 22 days, but 1 day had 10 hours (2 hours overtime).
    const attendance: AttendanceRecord[] = Array.from({ length: 21 }, () =>
      createAttendance("present", 8),
    );
    attendance.push(createAttendance("present", 10)); // 2 hours overtime

    const result = calculatePayroll(profile, attendance, config);

    expect(result.overtimeHours).toBe(2);
    expect(result.overtimeRate).toBe(150);
    expect(result.bonus).toBe(300); // 2 * 150
    expect(result.grossSalary).toBe(30300); // 30000 + 300
    expect(result.netSalary).toBe(30300);
  });

  it("respects a basicSalary of 0 without falling back to 0", () => {
    const profile: EmployeeSalaryProfile = {
      id: "123",
      basicSalary: 0,
      overtimeRate: 150,
      isActive: true,
      updatedAt: Timestamp.now(),
    };

    const attendance: AttendanceRecord[] = Array.from({ length: 22 }, () =>
      createAttendance("present", 8),
    );
    const result = calculatePayroll(profile, attendance, config);

    expect(result.basicSalary).toBe(0);
    expect(result.grossSalary).toBe(0);
    expect(result.netSalary).toBe(0);
  });

  it("falls back to 0 and 100 when profile is missing", () => {
    // Missing profile (legacy employee)
    const result = calculatePayroll(null, [], config);

    expect(result.basicSalary).toBe(0);
    expect(result.overtimeRate).toBe(100);
    expect(result.leaveDeduction).toBeCloseTo(0);
  });

  it("guards against standardWorkingDays <= 0 without producing Infinity or NaN", () => {
    const profile: EmployeeSalaryProfile = {
      id: "123",
      basicSalary: 30000,
      overtimeRate: 150,
      isActive: true,
      updatedAt: Timestamp.now(),
    };
    const zeroConfig: PayrollConfig = { ...config, standardWorkingDays: 0 };
    const result = calculatePayroll(profile, [], zeroConfig);

    expect(Number.isFinite(result.leaveDeduction)).toBe(true);
    expect(result.leaveDeduction).toBe(0);
    expect(result.netSalary).toBe(30000);
  });

  it("computes taxDeduction on post-leave taxable gross when taxPercentage > 0 and absences occur", () => {
    const profile: EmployeeSalaryProfile = {
      id: "123",
      basicSalary: 30000,
      overtimeRate: 150,
      isActive: true,
      updatedAt: Timestamp.now(),
    };
    const attendance: AttendanceRecord[] = Array.from({ length: 11 }, () =>
      createAttendance("present", 8),
    );
    const taxedConfig: PayrollConfig = { ...config, taxPercentage: 10 };

    const result = calculatePayroll(profile, attendance, taxedConfig);

    expect(result.leaveDeduction).toBe(15000);
    expect(result.grossSalary).toBe(30000);
    expect(result.taxDeduction).toBe(1500);
    expect(result.deductions).toBe(16500);
    expect(result.netSalary).toBe(13500);
  });

  it("computes taxDeduction on (gross + overtimeBonus - leaveDeduction) when both overtime and absences exist", () => {
    const profile: EmployeeSalaryProfile = {
      id: "123",
      basicSalary: 22000,
      overtimeRate: 200,
      isActive: true,
      updatedAt: Timestamp.now(),
    };
    const attendance: AttendanceRecord[] = [
      ...Array.from({ length: 10 }, () => createAttendance("present", 8)),
      createAttendance("present", 13), // 5 hours overtime -> 1000 bonus
    ];
    const taxedConfig: PayrollConfig = { ...config, taxPercentage: 10 };

    const result = calculatePayroll(profile, attendance, taxedConfig);

    expect(result.leaveDeduction).toBe(11000);
    expect(result.bonus).toBe(1000);
    expect(result.grossSalary).toBe(23000);
    // Taxable gross = 23000 - 11000 = 12000; 10% tax = 1200
    expect(result.taxDeduction).toBe(1200);
    expect(result.deductions).toBe(12200);
    expect(result.netSalary).toBe(10800);
  });

  it("clamps taxable gross to 0 when leaveDeduction >= grossSalary (no negative tax)", () => {
    const profile: EmployeeSalaryProfile = {
      id: "123",
      basicSalary: 30000,
      overtimeRate: 150,
      isActive: true,
      updatedAt: Timestamp.now(),
    };
    const penalizedConfig: PayrollConfig = {
      ...config,
      taxPercentage: 10,
      leaveDeductionMultiplier: 2,
    };

    const result = calculatePayroll(profile, [], penalizedConfig);

    expect(result.grossSalary).toBe(30000);
    expect(result.leaveDeduction).toBe(60000);
    expect(result.taxDeduction).toBe(0);
    expect(result.netSalary).toBe(0);
  });
});
