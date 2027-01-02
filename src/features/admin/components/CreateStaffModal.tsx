import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { X } from "lucide-react";
import { PremiumCard as Card } from "@/shared/components/ui/PremiumCard";
import { PremiumButton as Button } from "@/shared/components/ui/PremiumButton";
import { NON_ADMIN_STAFF_ROLES } from "@/shared/constants/roles";
import { useCreateStaffUser } from "../hooks/useAdmin";
import { useDeliveryZones } from "../hooks/useDeliveryZones";
import { toast } from "react-hot-toast";

const staffSchema = z
  .object({
    fullName: z.string().min(2, "Name is required"),
    email: z.string().email("Invalid email"),
    phone: z.string().min(10, "Phone is required (e.g. +919876543210)"),
    password: z
      .string()
      .min(12, "Password must be at least 12 characters")
      .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
      .regex(/[a-z]/, "Password must contain at least one lowercase letter")
      .regex(/[0-9]/, "Password must contain at least one number")
      .regex(
        /[^A-Za-z0-9]/,
        "Password must contain at least one special character",
      ),
    role: z.enum(NON_ADMIN_STAFF_ROLES as [string, ...string[]]),
    kitchenId: z.string().optional(),
    vehicleType: z.enum(["bike", "bicycle", "on_foot", "other"]).optional(),
    zoneIds: z.array(z.string()).optional(),
    shifts: z.array(z.string()).optional(),
    basicSalary: z.coerce.number().min(0, "Base salary must be >= 0"),
    overtimeRate: z.coerce.number().min(0, "Overtime rate must be >= 0"),
  })
  .superRefine((data, ctx) => {
    if (data.role === "kitchen" && !data.kitchenId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["kitchenId"],
        message: "Kitchen ID is required",
      });
    }
    if (data.role === "delivery_partner") {
      if (!data.vehicleType)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["vehicleType"],
          message: "Vehicle Type is required",
        });
      if (!data.zoneIds || data.zoneIds.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["zoneIds"],
          message: "At least one Delivery Zone must be assigned",
        });
      }
    }
  });

type StaffForm = z.infer<typeof staffSchema>;

interface Props {
  onClose: () => void;
}

export function CreateStaffModal({ onClose }: Props) {
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<StaffForm>({
    resolver: zodResolver(staffSchema),
    defaultValues: {
      role: "kitchen",
      vehicleType: "bike",
      phone: "+91 ",
      zoneIds: [],
      shifts: ["breakfast", "lunch", "dinner"],
      basicSalary: 15000,
      overtimeRate: 100,
    },
  });

  const selectedRole = watch("role");
  const createMutation = useCreateStaffUser();
  const { data: zones = [], isLoading: isLoadingZones } = useDeliveryZones();

  const onSubmit = async (data: StaffForm) => {
    try {
      const payload: any = { ...data };
      if (data.role === "delivery_partner") {
        payload.zoneIds = data.zoneIds || [];
        payload.shifts = data.shifts || ["breakfast", "lunch", "dinner"];
      }
      await createMutation.mutateAsync(payload);
      toast.success("Staff account created successfully!");
      onClose();
    } catch {
      // Error handled globally via QueryClient
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-ink-900/50 backdrop-blur-sm overflow-y-auto">
      <Card className="w-full max-w-lg bg-white overflow-hidden flex flex-col max-h-[90dvh] my-auto">
        <div className="flex items-center justify-between p-4 border-b border-rice-200 shrink-0">
          <h2 className="text-lg sm:text-xl font-semibold text-ink-900">
            Provision Staff Account
          </h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-2 text-ink-500 hover:text-ink-900 rounded-full hover:bg-rice-100 transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>

        <div className="overflow-y-auto p-4 sm:p-6">
          <form
            id="staff-form"
            onSubmit={handleSubmit(onSubmit)}
            className="space-y-4"
          >
            <div className="space-y-1">
              <label className="text-sm font-medium text-ink-700">
                Full Name
              </label>
              <input
                {...register("fullName")}
                placeholder="John Doe"
                className="w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600"
              />
              {errors.fullName && (
                <p className="text-sm text-danger">{errors.fullName.message}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div className="space-y-1">
                <label className="text-sm font-medium text-ink-700">
                  Email Address
                </label>
                <input
                  type="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  {...register("email")}
                  className="lowercase w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600"
                />
                {errors.email && (
                  <p className="text-xs text-danger">{errors.email.message}</p>
                )}
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-ink-700">
                  Phone (E.164)
                </label>
                <input
                  type="tel"
                  {...register("phone")}
                  placeholder="+91..."
                  className="w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600 font-data"
                />
                {errors.phone && (
                  <p className="text-xs text-danger">{errors.phone.message}</p>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium text-ink-700">
                Temporary Password
              </label>
              <input
                type="password"
                {...register("password")}
                className="w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600"
              />
              {errors.password && (
                <p className="text-xs text-danger">{errors.password.message}</p>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium text-ink-700">Role</label>
              <select
                {...register("role")}
                className="w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600 bg-white capitalize"
              >
                {NON_ADMIN_STAFF_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role.replace("_", " ")}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-4 bg-ink-50 p-4 rounded-lg border border-ink-100 mt-4">
              <h3 className="text-sm font-bold text-ink-900 mb-2">
                Salary Details
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div className="space-y-1">
                  <label className="text-sm font-medium text-ink-700">
                    Base Salary (Monthly) ₹
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    {...register("basicSalary")}
                    placeholder="15000"
                    className="w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600 font-data"
                  />
                  {errors.basicSalary && (
                    <p className="text-xs text-danger">
                      {errors.basicSalary.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium text-ink-700">
                    Overtime Rate (Per Hour) ₹
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    {...register("overtimeRate")}
                    placeholder="100"
                    className="w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600 font-data"
                  />
                  {errors.overtimeRate && (
                    <p className="text-xs text-danger">
                      {errors.overtimeRate.message}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {selectedRole === "kitchen" && (
              <div className="space-y-1 bg-rice-50 p-4 rounded-lg border border-rice-200">
                <label className="text-sm font-medium text-ink-700">
                  Kitchen Assignment ID
                </label>
                <input
                  {...register("kitchenId")}
                  placeholder="e.g. KITCHEN_CENTRAL"
                  className="w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600 font-data"
                />
                {errors.kitchenId && (
                  <p className="text-xs text-danger">
                    {errors.kitchenId.message}
                  </p>
                )}
              </div>
            )}

            {selectedRole === "delivery_partner" && (
              <div className="space-y-4 bg-rice-50 p-4 rounded-lg border border-rice-200">
                <div className="space-y-1">
                  <label className="text-sm font-medium text-ink-700">
                    Vehicle Type
                  </label>
                  <select
                    {...register("vehicleType")}
                    className="w-full h-10 px-3 rounded-lg border border-rice-300 focus:ring-2 focus:ring-leaf-600 bg-white"
                  >
                    <option value="bike">Bike</option>
                    <option value="bicycle">Bicycle</option>
                    <option value="on_foot">On Foot</option>
                    <option value="other">Other</option>
                  </select>
                  {errors.vehicleType && (
                    <p className="text-xs text-danger">
                      {errors.vehicleType.message}
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-ink-700 flex justify-between items-center">
                    <span>Assigned Zones</span>
                    {isLoadingZones && (
                      <span className="text-xs text-ink-500 font-sans">
                        Loading zones...
                      </span>
                    )}
                  </label>

                  {zones.length === 0 ? (
                    <div className="text-xs text-danger italic py-2 bg-white rounded-lg px-3 border border-dashed border-danger">
                      No delivery zones exist. You must create a delivery zone
                      before creating a Delivery Partner.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 max-h-36 overflow-y-auto border border-rice-300 rounded-lg p-2.5 bg-white">
                      {zones.map((zone) => (
                        <label
                          key={zone.id}
                          className="flex items-center gap-2 text-sm text-ink-700 cursor-pointer hover:bg-rice-50 p-1 rounded"
                        >
                          <input
                            type="checkbox"
                            value={zone.id}
                            {...register("zoneIds")}
                            className="rounded border-rice-300 text-leaf-600 focus:ring-leaf-500"
                          />
                          <span className="truncate">{zone.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  {errors.zoneIds && (
                    <p className="text-xs text-danger">
                      {errors.zoneIds.message}
                    </p>
                  )}
                </div>
                <div className="space-y-2 pt-2 border-t border-rice-200">
                  <label className="text-sm font-medium text-ink-700">
                    Eligible Shifts
                  </label>
                  <div className="grid grid-cols-3 gap-2 bg-white border border-rice-300 rounded-lg p-2.5">
                    {["breakfast", "lunch", "dinner"].map((shift) => (
                      <label
                        key={shift}
                        className="flex items-center gap-2 text-sm text-ink-700 cursor-pointer hover:bg-rice-50 p-1 rounded"
                      >
                        <input
                          type="checkbox"
                          value={shift}
                          {...register("shifts")}
                          className="rounded border-rice-300 text-leaf-600 focus:ring-leaf-500"
                        />
                        <span className="capitalize truncate">{shift}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </form>
        </div>

        <div className="p-4 border-t border-rice-200 bg-rice-25 flex justify-end gap-3">
          <Button
            variant="ghost"
            onClick={onClose}
            disabled={createMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="staff-form"
            isLoading={createMutation.isPending}
          >
            Create Account
          </Button>
        </div>
      </Card>
    </div>
  );
}
