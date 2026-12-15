"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { z } from "zod";
import { EMPLOYEE_STATUSES, employeeCreateSchema, labelOf, mobileDigits } from "@gc/shared";
import { PageHeader, Section } from "@/components/common/page-header";
import { FormGrid, SelectField, SwitchField, TextField } from "@/components/common/form-fields";
import { Button } from "@/components/ui/button";
import { api, ApiError, useApi, useApiMutation } from "@/lib/api";
import { useFormKeys } from "@/hooks/use-form-keys";
import { useSession } from "@/lib/session";
import { AccessPicker, type AccessValue } from "@/components/office/access-picker";

export interface EmployeeRow {
  id: string;
  employeeNo: string;
  name: string;
  email: string | null;
  phone: string | null;
  department: string | null;
  jobTitle: string | null;
  status: string;
  branchId: string | null;
  joiningDate: string;
  branch: { id: string; code: string; name: string } | null;
  user: { id: string; email: string | null; phone: string | null; isActive: boolean; role: { id: string; code: string; name: string } } | null;
}

// Creating a login alongside the employee needs a mobile number (their sign-in name), a role and a password; the
// schema enforces that here so the form shows the message next to the right field before anything is sent.
const formSchema = employeeCreateSchema
  .omit({ userId: true })
  .extend({ createLogin: z.boolean(), roleId: z.string().optional(), password: z.string().optional() })
  .superRefine((v, ctx) => {
    if (!v.createLogin) return;
    if (mobileDigits(v.phone).length !== 10) ctx.addIssue({ code: "custom", path: ["phone"], message: "Enter a 10-digit mobile number: it is their login name" });
    if (!v.roleId) ctx.addIssue({ code: "custom", path: ["roleId"], message: "Choose a role" });
    if (!v.password || v.password.length < 8) ctx.addIssue({ code: "custom", path: ["password"], message: "At least 8 characters" });
  });
type Values = z.input<typeof formSchema>;

const toDateInput = (iso?: string) => (iso ? iso.slice(0, 10) : new Date().toISOString().slice(0, 10));

export function EmployeeForm({ employee }: { employee?: EmployeeRow }) {
  const router = useRouter();
  const { can, user } = useSession();
  const editing = !!employee;
  const branches = useApi<{ items: { id: string; code: string; name: string }[] }>("/branches", { pageSize: 100, isActive: "true" });
  // Kailash runs one branch (Vellore). While that is so there is nothing to choose: staff go on that branch.
  const branchItems = branches.data?.items ?? [];
  const onlyBranch = branchItems.length === 1 ? branchItems[0] : null;
  const roles = useApi<{ items: { id: string; name: string; code: string; permissions: string[] }[] }>(can("user.read") ? "/roles" : null, { pageSize: 100 });
  const canLogin = !editing && can("user.write");
  // Deciding what each person can see (Tally included) is the Super Admin's alone; others never see this section.
  const isSuperAdmin = user.role.code === "OWNER";
  const [access, setAccess] = useState<AccessValue>({ useCustomAccess: false, codes: [] });
  const [savedAccess, setSavedAccess] = useState<string>("");
  const loginUserId = employee?.user?.id ?? null;
  const currentAccess = useApi<{ useCustomAccess: boolean; customPermissions: string[]; rolePermissions: string[]; roleName: string }>(
    isSuperAdmin && loginUserId ? `/users/${loginUserId}/access` : null,
  );
  useEffect(() => {
    const d = currentAccess.data;
    if (!d) return;
    const v = { useCustomAccess: d.useCustomAccess, codes: d.useCustomAccess ? d.customPermissions : d.rolePermissions };
    setAccess(v);
    setSavedAccess(JSON.stringify({ u: v.useCustomAccess, c: [...v.codes].sort() }));
  }, [currentAccess.data]);

  const form = useForm<Values>({
    resolver: zodResolver(formSchema) as unknown as Resolver<Values>,
    defaultValues: employee
      ? {
          employeeNo: employee.employeeNo,
          name: employee.name,
          email: employee.email ?? "",
          phone: employee.phone ?? "",
          department: employee.department ?? "",
          jobTitle: employee.jobTitle ?? "",
          branchId: employee.branchId ?? "",
          joiningDate: toDateInput(employee.joiningDate) as unknown as Date,
          status: employee.status as (typeof EMPLOYEE_STATUSES)[number],
          createLogin: false,
        }
      : { employeeNo: "", name: "", email: "", phone: "", department: "", jobTitle: "", branchId: "", joiningDate: toDateInput() as unknown as Date, status: "ACTIVE", createLogin: canLogin, roleId: "", password: "" },
  });
  const createLogin = form.watch("createLogin");

  const save = useApiMutation(async (v: Values) => {
    const { createLogin: login, roleId, password, ...rest } = v;
    const body = { ...rest, branchId: rest.branchId || onlyBranch?.id || null, email: rest.email || null, phone: rest.phone || null };
    if (editing) {
      const out = await api(`/employees/${employee!.id}`, { method: "PATCH", body });
      const now = JSON.stringify({ u: access.useCustomAccess, c: [...access.codes].sort() });
      if (isSuperAdmin && loginUserId && now !== savedAccess) {
        await api(`/users/${loginUserId}/access`, { method: "PUT", body: { useCustomAccess: access.useCustomAccess, codes: access.codes } });
      }
      return out;
    }
    if (login) {
      const extra = isSuperAdmin && access.useCustomAccess ? { access: { useCustomAccess: true, codes: access.codes } } : {};
      return api("/employees/with-login", { method: "POST", body: { ...body, roleId, password, branchIds: body.branchId ? [body.branchId] : [], ...extra } });
    }
    return api("/employees", { method: "POST", body });
  }, ["/employees", "/users", "/attendance", "/auth/me"]);

  const submit = form.handleSubmit((v) =>
    save.mutate(v, {
      onSuccess: () => {
        toast.success(editing ? "Employee updated" : "Employee created");
        router.replace("/office/employees");
      },
      onError: (e: ApiError) => {
        e.issues?.forEach((i) => form.setError(i.path as never, { message: i.message }));
        toast.error(e.message);
      },
    }),
  );
  const ref = useFormKeys<HTMLFormElement>(() => submit());
  const readOnly = !can("employee.write");

  return (
    <>
      <PageHeader
        title={editing ? employee!.name : "New employee"}
        description={editing ? `${employee!.employeeNo} · attendance and login details` : "Add a staff member. Give them a login so they can check in with their own phone."}
        back={{ href: "/office/employees", label: "Employees" }}
        actions={
          !readOnly && (
            <Button type="submit" form="employee-form" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          )
        }
      />
      <form id="employee-form" ref={ref} onSubmit={submit} className="max-w-4xl space-y-4">
        <Section title="1. Employee details">
          <FormGrid>
            <TextField control={form.control} name="name" label="Full name" required autoFocus />
            <TextField control={form.control} name="employeeNo" label="Employee ID" required placeholder="e.g. KC-014" />
            <TextField
              control={form.control}
              name="phone"
              label="Mobile number"
              type="tel"
              required={!editing && createLogin}
              hint={(!editing && createLogin) || employee?.user ? "Also their login name: they sign in and check in with it." : undefined}
            />
            <TextField control={form.control} name="jobTitle" label="Job title" placeholder="e.g. Sales executive" />
            <TextField control={form.control} name="department" label="Department" placeholder="e.g. Sales, Godown, Accounts" />
            {!onlyBranch && (
              <SelectField
                control={form.control}
                name="branchId"
                label="Branch"
                allowEmpty="All branches"
                options={branchItems.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` }))}
              />
            )}
            <TextField control={form.control} name="joiningDate" label="Joining date" type="date" />
            <SelectField control={form.control} name="status" label="Status" options={EMPLOYEE_STATUSES.map((s) => ({ value: s, label: labelOf(s) }))} />
          </FormGrid>
        </Section>

        <Section title="2. Login">
          {editing ? (
            employee!.user ? (
              <div className="space-y-1 text-[13.5px]">
                <div>
                  Signs in with <span className="font-medium">{[employee!.user.phone, employee!.user.email].filter(Boolean).join(" or ")}</span> · {employee!.user.role.name}
                </div>
                <div className="text-muted-foreground">
                  They check in by scanning the attendance screen, then entering their mobile number and password. Change the role or password under Settings → Users.
                </div>
              </div>
            ) : (
              <p className="text-[13.5px] text-muted-foreground">This employee has no login, so they cannot check in themselves. Attendance can still be marked by the office.</p>
            )
          ) : canLogin ? (
            <div className="space-y-4">
              <SwitchField control={form.control} name="createLogin" label="Create a login for this employee" />
              {createLogin && (
                <FormGrid>
                  <p className="text-[13px] text-muted-foreground sm:col-span-2">They sign in to the app and check in with their mobile number and this password.</p>
                  <SelectField
                    control={form.control}
                    name="roleId"
                    label="Role"
                    required
                    options={(roles.data?.items ?? []).filter((r) => r.code !== "ATTENDANCE_DISPLAY").map((r) => ({ value: r.id, label: r.name }))}
                  />
                  <TextField control={form.control} name="password" label="Password" type="password" autoComplete="new-password" required hint="At least 8 characters. They can change it after signing in." />
                  <TextField control={form.control} name="email" label="Email (optional)" type="email" hint="Only if they also want to sign in with an email." />
                </FormGrid>
              )}
            </div>
          ) : (
            <p className="text-[13.5px] text-muted-foreground">You can add the employee record. A login needs the user-management permission.</p>
          )}
        </Section>

        {isSuperAdmin && ((!editing && canLogin && createLogin) || (editing && employee!.user)) && (
          <AccessPicker
            value={access}
            onChange={setAccess}
            roleName={editing ? employee!.user!.role.name : roles.data?.items.find((r) => r.id === form.watch("roleId"))?.name}
            roleDefaults={editing ? (currentAccess.data?.rolePermissions ?? []) : (roles.data?.items.find((r) => r.id === form.watch("roleId"))?.permissions ?? [])}
          />
        )}
      </form>
    </>
  );
}
