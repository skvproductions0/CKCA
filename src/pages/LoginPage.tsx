import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate } from "react-router-dom";
import { School, Eye, EyeOff, Crown, Sparkles } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useApp } from "../context/AppContext";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { apiCall, cn } from "../utils/helpers";

const loginSchema = z.object({
  schoolCode: z.string().optional(),
  username: z.string().min(1, "Username or Email is required"),
  password: z.string().min(1, "Password is required"),
});

type LoginForm = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const { login, hasSignedIn } = useAuth();
  const { success, error: showError } = useToast();
  const { schoolSettings } = useApp();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<"school" | "creator">("school");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [setup, setSetup] = useState<boolean | null>(hasSignedIn ? false : null);
  const [changeRequired, setChangeRequired] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showRecovery, setShowRecovery] = useState(false);

  useEffect(() => {
    if (hasSignedIn) return;
    // During a dev reload the renderer may be newer than the running Electron main process.
    if (!window.api?.auth?.needsSetup) {
      setSetup(false);
      return;
    }
    let active = true;
    apiCall(() => window.api.auth.needsSetup()).then(required => {
      if (active) setSetup(required);
    }).catch(err => {
      if (!active) return;
      const message = err instanceof Error ? err.message : "Could not check account setup";
      if (!message.includes("No handler registered for 'auth:needsSetup'")) showError(message);
      setSetup(false);
    });
    return () => { active = false; };
  }, [hasSignedIn]);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      schoolCode: "CKCA01",
      username: "",
      password: "",
    },
  });

  const handleTabSwitch = (tab: "school" | "creator") => {
    setActiveTab(tab);
    setChangeRequired(false);
    setShowPassword(false);
    setReplacement("");
    setConfirmation("");
    setValue("username", tab === "creator" ? "creator" : "");
    setValue("password", "");
  };

  const onSubmit = async (data: LoginForm) => {
    setLoading(true);
    try {
      const schoolCode = activeTab === "school" ? (data.schoolCode || "CKCA01") : undefined;
      if (changeRequired && replacement !== confirmation) throw new Error("New passwords do not match.");
      const loggedInUser = await login(data.username, data.password, schoolCode, changeRequired ? replacement : undefined);
      success(`Welcome, ${loggedInUser.fullName}!`);

      if (loggedInUser.role === "CREATOR") {
        navigate("/creator/dashboard");
      } else {
        navigate("/dashboard");
      }
    } catch (err) {
      if (err instanceof Error && err.message === "PASSWORD_CHANGE_REQUIRED") {
        setChangeRequired(true);
        setShowPassword(false);
      } else {
        showError(err instanceof Error ? err.message : "Login failed");
      }
    } finally {
      setLoading(false);
    }
  };

  if (setup === null) return <div className="p-8 text-ink-muted">Checking local accounts…</div>;
  if (setup) return <FirstRun onReady={() => setSetup(false)} />;
  if (showRecovery) {
    return (
      <RecoveryReset
        initialTab={activeTab}
        onBack={() => setShowRecovery(false)}
      />
    );
  }

  return (
    <div className="min-h-screen flex">
      {/* Left side brand / hero */}
      <div
        className={cn(
          "hidden lg:flex lg:w-1/2 items-center justify-center p-12 transition-all duration-500",
          activeTab === "creator"
            ? "bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white"
            : "bg-gradient-to-br from-primary-600 to-primary-900 text-white"
        )}
      >
        <div className="max-w-md">
          {activeTab === "creator" ? (
            <>
              <div className="w-16 h-16 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center mb-8 text-amber-400 shadow-xl shadow-amber-500/10">
                <Crown className="w-9 h-9" />
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30 mb-4">
                <Sparkles className="w-3.5 h-3.5" /> Developer & Owner Layer
              </div>
              <h1 className="text-4xl font-bold mb-4 tracking-tight">System Creator Portal</h1>
              <p className="text-slate-300 text-lg leading-relaxed">
                Super-administrative control plane sitting above Super Admins. Manage all schools, multi-tenant databases, global features, and system integrity.
              </p>
              <div className="mt-8 space-y-2.5 text-sm text-slate-300">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  <span>Cross-school view/manage mode with instant exit</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  <span>Feature toggle registry & plan presets</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  <span>Global audit trail and disaster recovery</span>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="w-16 h-16 rounded-2xl bg-white/20 flex items-center justify-center mb-8">
                <School className="w-10 h-10" />
              </div>
              <h1 className="text-4xl font-bold mb-4">
                {(schoolSettings?.schoolName as string) || "CK CAREER ACADEMY"}
              </h1>
              <p className="text-primary-100 text-lg">
                Complete school management solution for administration, fees, attendance, and results.
              </p>
              <div className="mt-8 grid grid-cols-2 gap-4">
                {[
                  "Student Management",
                  "Fee Collection",
                  "Attendance Tracking",
                  "Result Management",
                ].map((f) => (
                  <div key={f} className="bg-white/10 rounded-lg p-3 text-sm">
                    {f}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Right side login form */}
      <div className="flex-1 flex items-center justify-center p-8 bg-canvas text-ink">
        <div className="w-full max-w-md">
          <div className="lg:hidden flex items-center gap-3 mb-8">
            <div className="w-12 h-12 rounded-xl bg-primary flex items-center justify-center shadow-primary">
              <School className="w-7 h-7 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-lg text-ink">School Management</h1>
              <p className="text-sm text-ink-muted">Sign in to continue</p>
            </div>
          </div>

          <div className="card p-8 shadow-modal">
            {/* Tab switch between School Staff & Creator */}
            <div className="flex rounded-xl bg-surface-muted p-1 mb-6 border border-subtle">
              <button
                type="button"
                onClick={() => handleTabSwitch("school")}
                className={cn(
                  "flex-1 py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-all",
                  activeTab === "school"
                    ? "bg-surface text-primary shadow-sm"
                    : "text-ink-muted hover:text-ink"
                )}
              >
                <School className="w-3.5 h-3.5" />
                <span>School Staff</span>
              </button>
              <button
                type="button"
                onClick={() => handleTabSwitch("creator")}
                className={cn(
                  "flex-1 py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-all",
                  activeTab === "creator"
                    ? "bg-amber-500 text-slate-950 font-bold shadow-sm"
                    : "text-ink-muted hover:text-amber-500"
                )}
              >
                <Crown className="w-3.5 h-3.5" />
                <span>Creator Portal</span>
              </button>
            </div>

            <div className="mb-6">
              <h2 className="text-2xl font-bold text-ink">
                {activeTab === "creator" ? "Creator Console Sign In" : "Welcome back"}
              </h2>
              <p className="text-ink-muted text-sm mt-1">
                {activeTab === "creator"
                  ? "Logs in directly without school code with root privileges"
                  : "Enter your credentials to access your school"}
              </p>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {activeTab === "school" && (
                <Input
                  label="School Code"
                  placeholder="e.g. CKCA01"
                  error={errors.schoolCode?.message}
                  {...register("schoolCode")}
                />
              )}

              <Input
                label="Username or Email"
                placeholder={activeTab === "creator" ? "Enter creator username" : "Enter username"}
                error={errors.username?.message}
                {...register("username")}
              />

              <div className="relative">
                <Input
                  label="Password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Enter password"
                  error={errors.password?.message}
                  {...register("password")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-[34px] text-ink-muted hover:text-ink"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {changeRequired && (
                <div className="space-y-3">
                  <p className="text-sm text-ink-secondary">Set a new password before signing in. Use at least 10 characters.</p>
                  <Input id="replacement" label="New password" type="password" autoComplete="new-password" required minLength={10}
                    value={replacement} onChange={e => setReplacement(e.target.value)} />
                  <Input id="confirmation" label="Confirm new password" type="password" autoComplete="new-password" required
                    value={confirmation} onChange={e => setConfirmation(e.target.value)} />
                </div>
              )}
              <Button
                type="submit"
                loading={loading}
                className={cn(
                  "w-full mt-2",
                  activeTab === "creator" &&
                  "bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold border-none shadow-lg shadow-amber-500/20"
                )}
              >
                {changeRequired ? "Change password and sign in" : activeTab === "creator" ? "Enter Creator Console" : "Sign In to School"}
              </Button>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => setShowRecovery(true)}
                  className="text-xs font-medium text-ink-muted hover:text-primary hover:underline"
                >
                  Forgot password? Use offline recovery code
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

function FirstRun({ onReady }: { onReady: () => void }) {
  const [busy, setBusy] = useState(false);
  const { success, error } = useToast();
  return (
    <main className="min-h-screen grid place-items-center p-6 bg-canvas">
      <form className="card w-full max-w-lg p-8 space-y-4" onSubmit={async event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        if (data.get("admin") !== data.get("adminConfirm") || data.get("creator") !== data.get("creatorConfirm")) {
          error("Passwords do not match. Check both confirmations.");
          return;
        }
        setBusy(true);
        try {
          await apiCall(() => window.api.auth.setup(String(data.get("admin")), String(data.get("creator"))));
          success("Accounts ready. Sign in as admin with school code CKCA01.");
          onReady();
        } catch (err) {
          error(err instanceof Error ? err.message : "Account setup failed");
          setBusy(false);
        }
      }}>
        <h1 className="text-2xl font-bold text-ink">Set up offline accounts</h1>
        <p className="text-sm text-ink-muted">Choose two different passwords with at least 10 characters each. Store them safely. Only the system owner should know the Creator password.</p>
        {["admin", "creator"].map(name => (
          <fieldset key={name} className="space-y-3">
            <legend className="font-semibold text-ink">{name === "admin" ? "School admin · CKCA01" : "System owner"} · {name}</legend>
            <Input label="Password" id={name} name={name} required minLength={10} type="password" autoComplete="new-password" />
            <Input label="Confirm password" id={name + "Confirm"} name={name + "Confirm"} required type="password" autoComplete="new-password" />
          </fieldset>
        ))}
        <Button type="submit" loading={busy} className="w-full">Create offline accounts</Button>
      </form>
    </main>
  );
}

function RecoveryReset({
  initialTab,
  onBack,
}: {
  initialTab: "school" | "creator";
  onBack: () => void;
}) {
  const { success, error } = useToast();
  const [isCreator, setIsCreator] = useState(initialTab === "creator");
  const [schoolCode, setSchoolCode] = useState("CKCA01");
  const [username, setUsername] = useState(initialTab === "creator" ? "creator" : "");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.trim().length < 10) {
      error("New password must be at least 10 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      error("New passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiCall(() =>
        window.api.security.resetWithRecoveryCode({
          isCreator,
          schoolCode: isCreator ? undefined : schoolCode,
          username,
          recoveryCode,
          newPassword,
        })
      );
      success(`Password reset! ${res.remainingCodes} recovery code(s) remaining. Sign in with your new password.`);
      onBack();
    } catch (err) {
      error(err instanceof Error ? err.message : "Could not reset password");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen grid place-items-center p-6 bg-canvas">
      <form className="card w-full max-w-md p-7 space-y-4" onSubmit={handleSubmit}>
        <div>
          <h1 className="text-xl font-bold text-ink">Offline Password Recovery</h1>
          <p className="text-xs text-ink-muted mt-1">
            Use one of your single-use recovery codes to set a new password without internet access.
          </p>
        </div>

        <div className="flex gap-2 p-1 rounded-xl bg-surface-muted border border-subtle">
          <button
            type="button"
            onClick={() => { setIsCreator(false); setUsername(""); }}
            className={cn(
              "flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors",
              !isCreator ? "bg-surface text-ink shadow-sm" : "text-ink-muted"
            )}
          >
            School Account
          </button>
          <button
            type="button"
            onClick={() => { setIsCreator(true); setUsername("creator"); }}
            className={cn(
              "flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors",
              isCreator ? "bg-amber-500 text-slate-950 font-bold" : "text-ink-muted"
            )}
          >
            Creator Account
          </button>
        </div>

        {!isCreator && (
          <Input
            id="rec-school"
            label="School Code"
            required
            value={schoolCode}
            onChange={(e) => setSchoolCode(e.target.value)}
            placeholder="e.g. CKCA01"
          />
        )}
        <Input
          id="rec-username"
          label="Username"
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder={isCreator ? "creator" : "Enter username"}
        />
        <Input
          id="rec-code"
          label="Single-Use Recovery Code"
          required
          value={recoveryCode}
          onChange={(e) => setRecoveryCode(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-XXXX"
        />
        <Input
          id="rec-new-pass"
          label="New Password (min 10 chars)"
          type="password"
          required
          minLength={10}
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
        <Input
          id="rec-confirm-pass"
          label="Confirm New Password"
          type="password"
          required
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
        />

        <div className="flex gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onBack} className="flex-1">
            Back to Login
          </Button>
          <Button type="submit" loading={busy} className="flex-1">
            Reset Password
          </Button>
        </div>
      </form>
    </main>
  );
}
