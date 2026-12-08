import { Wordmark } from "@/components/shell/parts";
import "./portal.css";

/** The brand portal's sign-in and sign-up: one small card. */
export function PortalAuth({ children }: { children: React.ReactNode }) {
  return (
    <div className="pt-auth">
      <div className="pt-auth-card">
        <div className="row between"><Wordmark href="/" /><span className="pill" style={{ height: 22 }}>Brand portal</span></div>
        {children}
      </div>
      <span className="xs i4">© 2026 Kaviar</span>
    </div>
  );
}
