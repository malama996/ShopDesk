import { useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  Truck,
  Receipt,
  ChartNoAxesCombined,
  Users,
  Settings,
  Search,
  Bell,
  Menu,
  X,
  Plus,
  Minus,
  Trash2,
  LogOut,
  Eye,
  EyeOff,
  Download,
  Wifi,
  WifiOff,
  ArrowUpRight,
  AlertTriangle,
  ChevronDown,
  Store,
  ShieldCheck,
  Wallet,
  Clock3,
  CheckCircle2,
  Moon,
  Sun,
  ArrowLeft,
  ArrowRight,
  Smartphone,
  Layers,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const API =
  (import.meta as any).env.VITE_API_URL ||
  ((import.meta as any).env.DEV ? "http://localhost:8020/api/v1" : "/api/v1");
type User = { id: number; username: string; full_name: string; role: string };
type AppNotification = {
  id: number;
  title: string;
  body: string;
  kind: string;
  page: string;
  is_read: boolean;
  created_at: string;
};
let audioContext: AudioContext | null = null;
function notificationsSoundEnabled() {
  return localStorage.getItem("sd_sound") !== "off";
}
function playNotificationChime() {
  // A short three-note chime, generated in the browser, so no audio file is needed.
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    audioContext = audioContext || new Ctx();
    const ctx = audioContext;
    if (ctx.state === "suspended") void ctx.resume();
    const start = ctx.currentTime + 0.02;
    [880, 1174.66, 1567.98].forEach((frequency, index) => {
      const at = start + index * 0.13;
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.16, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.38);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.4);
    });
  } catch {
    /* audio is a nicety: never break the UI when a browser blocks it */
  }
}
function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
type Product = {
  id: number;
  name: string;
  sku: string;
  category: string;
  unit: string;
  cost_price: number;
  selling_price: number;
  quantity: number;
  reorder_level: number;
  active: boolean;
};
const money = (v: number | string) =>
  new Intl.NumberFormat("en-ZM", {
    style: "currency",
    currency: "ZMW",
    maximumFractionDigits: 2,
  }).format(Number(v || 0));
function App() {
  const [token, setToken] = useState(localStorage.getItem("sd_token") || "");
  const [user, setUser] = useState<User | null>(
    JSON.parse(localStorage.getItem("sd_user") || "null"),
  );
  const [page, setPage] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("page");
    return requested &&
      [
        "Dashboard",
        "Point of Sale",
        "Inventory",
        "Purchases",
        "Expenses",
        "Reports",
      ].includes(requested)
      ? requested
      : "Dashboard";
  });
  const [mobile, setMobile] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(
    () =>
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  );
  const [notice, setNotice] = useState("");
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [inbox, setInbox] = useState<{ unread: number; items: AppNotification[] }>({
    unread: 0,
    items: [],
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(
    () => (localStorage.getItem("sd_theme") as "light" | "dark") ||
      (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
  );
  useEffect(() => {
    const on = () => setOnline(true),
      off = () => setOnline(false),
      install = (e: Event) => {
        e.preventDefault();
        setInstallPrompt(e as BeforeInstallPromptEvent);
      },
      installedNow = () => setInstalled(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener("beforeinstallprompt", install);
    window.addEventListener("appinstalled", installedNow);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener("beforeinstallprompt", install);
      window.removeEventListener("appinstalled", installedNow);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("sd_theme", theme);
  }, [theme]);
  useEffect(() => {
    document.body.classList.toggle("auth-view", !token || !user);
  }, [token, user]);
  useEffect(() => {
    function closeMenus(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setNotificationOpen(false);
        setProfileOpen(false);
        setMobile(false);
      }
    }
    window.addEventListener("keydown", closeMenus);
    return () => window.removeEventListener("keydown", closeMenus);
  }, []);
  const headers = () => ({
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  });
  async function request(path: string, options: RequestInit = {}) {
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        ...options,
        headers: { ...headers(), ...(options.headers || {}) },
      });
    } catch {
      throw new Error(
        "Unable to reach ShopDesk. Check your internet connection and try again.",
      );
    }
    if (!res.ok) {
      let msg = "Something went wrong";
      try {
        msg = (await res.json()).detail || msg;
      } catch {}
      if (res.status === 401) {
        logout();
        setNotice("Your session has expired. Please sign in again.");
      }
      throw new Error(msg);
    }
    return res.status === 204 ? null : res.json();
  }
  function logout() {
    localStorage.removeItem("sd_token");
    localStorage.removeItem("sd_user");
    setToken("");
    setUser(null);
    setShowLogin(false);
    setMobile(false);
  }
  async function doLogin(username: string, password: string) {
    const res = await fetch(`${API}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Unable to sign in");
    localStorage.setItem("sd_token", data.access_token);
    localStorage.setItem("sd_user", JSON.stringify(data.user));
    setToken(data.access_token);
    setUser(data.user);
  }
  const { data: reorderAlerts } = useData<any>(
    request,
    token ? "/reports/reorder" : "",
  );
  const newestNotification = useRef(0);
  async function loadInbox() {
    if (!token) return;
    try {
      const data = await request("/notifications?limit=20");
      const newest = data?.items?.[0]?.id ?? 0;
      const arrived =
        newestNotification.current > 0 && newest > newestNotification.current;
      newestNotification.current = Math.max(newestNotification.current, newest);
      setInbox(data);
      if (arrived && notificationsSoundEnabled()) playNotificationChime();
    } catch {
      /* the bell simply keeps its last state when the API is unreachable */
    }
  }
  async function markInboxRead() {
    try {
      await request("/notifications/read", { method: "POST", body: JSON.stringify({}) });
      setInbox((current) => ({
        unread: 0,
        items: current.items.map((item) => ({ ...item, is_read: true })),
      }));
    } catch {
      /* ignore: the next poll reconciles the state */
    }
  }
  useEffect(() => {
    if (!token) return;
    void loadInbox();
    const timer = window.setInterval(() => void loadInbox(), 60000);
    const onFocus = () => void loadInbox();
    window.addEventListener("focus", onFocus);
    const fromServiceWorker = (event: MessageEvent) => {
      if (event.data?.type === "shopdesk-push") void loadInbox();
    };
    navigator.serviceWorker?.addEventListener("message", fromServiceWorker);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      navigator.serviceWorker?.removeEventListener("message", fromServiceWorker);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  if (!token || !user)
    return showLogin ? (
      <Login onLogin={doLogin} onBack={() => setShowLogin(false)} />
    ) : (
      <Landing onEnter={() => setShowLogin(true)} />
    );
  const isAdmin = ["admin", "manager"].includes(user.role);
  const isSystemAdmin = user.role === "admin";
  const nav = [
    ["Dashboard", LayoutDashboard],
    ["Point of Sale", ShoppingCart],
    ["Customers & Credit", Users],
    ["Inventory", Package],
    ["Purchases", Truck],
    ["Expenses", Receipt],
    ["Reports", ChartNoAxesCombined],
    ...(isSystemAdmin ? [["Team", Users] as const] : []),
  ] as const;
  const mobileNav = [
    ["Dashboard", LayoutDashboard],
    ["Point of Sale", ShoppingCart],
    ["Inventory", Package],
    ["Reports", ChartNoAxesCombined],
  ] as const;
  async function installApp() {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      setNotice(
        choice.outcome === "accepted"
          ? "ShopDesk is installed on this device."
          : "Installation cancelled. You can install later from Settings.",
      );
    } catch {
      setNotice(
        "Could not start the installation. Use your browser menu and choose Install app.",
      );
    } finally {
      setInstallPrompt(null);
    }
  }
  return (
    <div className="app-shell">
      {mobile && (
        <div
          className="sidebar-scrim"
          onClick={() => setMobile(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`sidebar ${mobile ? "open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <ShoppingCart size={25} />
          </div>
          <div>
            <b>
              Shop<span>Desk</span>
            </b>
            <small>Manage. Grow. Succeed.</small>
          </div>
          <button className="mobile-close" onClick={() => setMobile(false)}>
            <X />
          </button>
        </div>
        <button
          className="shop-switch"
          type="button"
          onClick={() => {
            setPage("Settings");
            setMobile(false);
          }}
          aria-label="Open shop settings"
        >
          <div className="shop-avatar">
            <Store size={17} />
          </div>
          <div>
            <b>Family Shop</b>
            <small>Retail workspace</small>
          </div>
          <ChevronDown size={15} />
        </button>
        <div className="nav-label">WORKSPACE</div>
        <nav>
          {nav.map(([label, Icon]) => (
            <button
              key={label}
              className={`nav-item ${page === label ? "active" : ""}`}
              onClick={() => {
                setPage(label);
                setMobile(false);
              }}
            >
              <Icon size={18} />
              <span>{label}</span>
              {label === "Inventory" && <i className="nav-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card">
            <ShieldCheck size={19} />
            <b>Your shop is protected</b>
            <small>Activity and stock movements are recorded.</small>
          </div>
          <button className="nav-item" onClick={() => setPage("Settings")}>
            <Settings size={18} />
            Settings
          </button>
          <button className="nav-item signout-nav" onClick={logout}>
            <LogOut size={18} />
            Sign out
          </button>
          <div className="profile">
            <button
              type="button"
              className="profile-summary"
              onClick={() => setProfileOpen((open) => !open)}
              aria-expanded={profileOpen}
            >
              <div className="avatar">
                {user.full_name
                  .split(" ")
                  .map((x) => x[0])
                  .slice(0, 2)
                  .join("")}
              </div>
              <div className="profile-text">
                <b>{user.full_name}</b>
                <small>{user.role}</small>
              </div>
              <ChevronDown size={14} />
            </button>
            {profileOpen && (
              <div className="profile-menu">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    setPage("Settings");
                    setMobile(false);
                  }}
                >
                  <Settings size={16} /> Account settings
                </button>
                <button type="button" className="logout-action" onClick={logout}>
                  <LogOut size={16} /> Sign out
                </button>
              </div>
            )}
            <button className="logout-icon" title="Sign out" onClick={logout}>
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <button className="hamburger" onClick={() => setMobile(true)}>
            <Menu />
          </button>
          <div className="crumb">
            <span className="crumb-root">Workspace</span> <span className="crumb-sep">/</span> <b>{page}</b>
          </div>
          <div className="top-actions">
            <div className={`connection ${online ? "" : "offline"}`}>
              {online ? <Wifi size={15} /> : <WifiOff size={15} />}
              <span>{online ? "Online" : "Offline"}</span>
            </div>
              <button
                type="button"
                className="icon-button theme-toggle"
                onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}
                aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
                title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              >
                {theme === "dark" ? <Sun size={19} /> : <Moon size={19} />}
              </button>
            <div className="notification-wrap">
              <button
                className="icon-button"
                type="button"
                onClick={() => {
                  setNotificationOpen((open) => !open);
                  setProfileOpen(false);
                  void loadInbox();
                }}
                aria-label={
                  inbox.unread
                    ? `Open notifications, ${inbox.unread} unread`
                    : "Open notifications"
                }
                aria-expanded={notificationOpen}
              >
                <Bell size={19} />
                {inbox.unread > 0 && (
                  <span className="notification-badge">
                    {inbox.unread > 9 ? "9+" : inbox.unread}
                  </span>
                )}
              </button>
              {notificationOpen && (
                <div className="notification-menu">
                  <div className="menu-heading">
                    <b>
                      Notifications
                      {inbox.unread > 0 && (
                        <span className="menu-count">{inbox.unread} new</span>
                      )}
                    </b>
                    <div className="menu-heading-actions">
                      {inbox.unread > 0 && (
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => void markInboxRead()}
                        >
                          Mark all read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotificationOpen(false)}
                        aria-label="Close notifications"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  </div>
                  {inbox.items.length > 0 ? (
                    inbox.items.slice(0, 6).map((item) => (
                      <button
                        type="button"
                        className={`notification-item ${item.is_read ? "read" : "unread"}`}
                        key={item.id}
                        onClick={() => {
                          setNotificationOpen(false);
                          setPage(
                            [
                              "Dashboard",
                              "Point of Sale",
                              "Inventory",
                              "Purchases",
                              "Expenses",
                              "Reports",
                            ].includes(item.page)
                              ? item.page
                              : "Dashboard",
                          );
                          if (!item.is_read) void markInboxRead();
                        }}
                      >
                        {item.kind === "cash_variance" ? (
                          <AlertTriangle size={16} />
                        ) : (
                          <Bell size={16} />
                        )}
                        <div>
                          <b>{item.title}</b>
                          <small>{item.body}</small>
                          <small className="notification-time">
                            {new Date(item.created_at).toLocaleString([], {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </small>
                        </div>
                      </button>
                    ))
                  ) : (
                    <div className="notification-empty">
                      <CheckCircle2 size={22} />
                      <div>
                        <b>You are all caught up</b>
                        <small>
                          Enable push notifications in Settings to be alerted
                          when stock runs low.
                        </small>
                      </div>
                    </div>
                  )}
                  {(reorderAlerts?.items || []).slice(0, 3).map((item: any) => (
                    <button
                      type="button"
                      className="notification-item"
                      key={item.product_id}
                      onClick={() => {
                        setNotificationOpen(false);
                        setPage("Reports");
                      }}
                    >
                      <AlertTriangle size={16} />
                      <div>
                        <b>{item.name}</b>
                        <small>
                          {item.available} available · buy {item.recommended_quantity}
                        </small>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div
              className="top-user"
              role="button"
              tabIndex={0}
              onClick={() => setProfileOpen((open) => !open)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setProfileOpen((open) => !open);
                }
              }}
              aria-expanded={profileOpen}
            >
              <div className="avatar small">
                {user.full_name
                  .split(" ")
                  .map((x) => x[0])
                  .slice(0, 2)
                  .join("")}
              </div>
              <span>{user.full_name}</span>
              <ChevronDown size={14} />
              {profileOpen && (
                <div className="top-profile-menu">
                  <div className="top-profile-info">
                    <b>{user.full_name}</b>
                    <small>@{user.username}</small>
                  </div>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setProfileOpen(false);
                      setPage("Settings");
                    }}
                  >
                    <Settings size={16} /> Settings
                  </button>
                  <button
                    type="button"
                    className="logout-action"
                    onClick={(event) => {
                      event.stopPropagation();
                      logout();
                    }}
                  >
                    <LogOut size={16} /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <div className="content page-shell" key={page}>
          {page === "Dashboard" ? (
            <Dashboard request={request} go={setPage} />
          ) : page === "Point of Sale" ? (
            <POS request={request} notify={setNotice} />
          ) : page === "Inventory" ? (
            <Inventory request={request} admin={isAdmin} />
          ) : page === "Purchases" ? (
            <Purchases request={request} admin={isAdmin} />
          ) : page === "Expenses" ? (
            <Expenses request={request} />
          ) : page === "Reports" ? (
            <Reports request={request} />
          ) : page === "Customers & Credit" ? (
            <CustomersCredit request={request} notify={setNotice} isAdmin={isAdmin} />
          ) : page === "Team" ? (
            <Team request={request} admin={isAdmin} />
          ) : (
            <SettingsPage
              theme={theme}
              setTheme={setTheme}
              installAvailable={Boolean(installPrompt)}
              installed={installed}
              onInstall={installApp}
              request={request}
              refreshNotifications={loadInbox}
              isSystemAdmin={isSystemAdmin}
            />
          )}
        </div>
        <footer className="app-footer">
          <span>
            © {new Date().getFullYear()} ShopDesk · Developed by{" "}
            <a
              className="footer-brand"
              href="https://zntech.tech"
              target="_blank"
              rel="noopener noreferrer"
            >
              zntech.tech
            </a>
          </span>
          <span>
            <ShieldCheck size={13} /> Secure shop workspace
          </span>
        </footer>
      </main>
      <nav className="mobile-dock" aria-label="Quick navigation">
        {mobileNav.map(([label, Icon]) => (
          <button
            key={label}
            className={page === label ? "active" : ""}
            onClick={() => setPage(label)}
          >
            <Icon size={20} />
            <span>{label === "Point of Sale" ? "Sell" : label}</span>
          </button>
        ))}
        <button onClick={() => setMobile(true)} aria-label="Open full menu">
          <Menu size={20} />
          <span>More</span>
        </button>
      </nav>
      {notice && (
        <div className="toast" onClick={() => setNotice("")}>
          {notice}
          <button>
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
function Login({
  onLogin,
  onBack,
}: {
  onLogin: (u: string, p: string) => Promise<void>;
  onBack: () => void;
}) {
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [show, setShow] = useState(false),
    [remember, setRemember] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onLogin(username, password);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-page">
      <GalleryBackdrop tone="auth" />
      <div className="login-backdrop" />
      <div className="login-top">
        <div className="brand light">
          <div className="brand-mark">
            <ShoppingCart size={27} />
          </div>
          <div>
            <b>
              Shop<span>Desk</span>
            </b>
            <small>Manage. Grow. Succeed.</small>
          </div>
        </div>
        <div className="login-top-actions">
          <button type="button" className="login-back" onClick={onBack}>
            <ArrowLeft size={15} /> Home
          </button>
          <div className="language">
            EN <ChevronDown size={14} />
          </div>
        </div>
      </div>
      <section className="login-hero">
        <div className="hero-copy">
          <h1>
            Your Shop.
            <br />
            Your Stock.
            <br />
            <em>Your Business.</em>
          </h1>
          <div className="hero-line" />
          <p>
            Manage sales, track inventory and understand the business. All in
            one place.
          </p>
          <div className="hero-features">
            <div>
              <span>
                <ChartNoAxesCombined />
              </span>
              <b>
                Sales
                <br />
                Management
              </b>
            </div>
            <div>
              <span>
                <Package />
              </span>
              <b>
                Inventory
                <br />
                Control
              </b>
            </div>
            <div>
              <span>
                <ShieldCheck />
              </span>
              <b>
                Secure &<br />
                Reliable
              </b>
            </div>
          </div>
        </div>
        <div className="login-card">
          <div className="login-logo">
            <div className="login-cart">
              <ShoppingCart size={38} />
            </div>
            <b>
              Shop<span>Desk</span>
            </b>
          </div>
          <h2>Welcome Back!</h2>
          <p className="login-sub">Sign in to continue to your shop</p>
          <form onSubmit={submit}>
            <label>Email address or username</label>
            <div className="field">
              <Users size={18} />
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                autoComplete="username"
                required
              />
            </div>
            <label>Password</label>
            <div className="field">
              <ShieldCheck size={18} />
              <input
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                autoComplete="current-password"
                required
              />
              <button type="button" onClick={() => setShow(!show)}>
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <div className="login-options">
              <label className="remember">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />{" "}
                Remember me
              </label>
              <button
                type="button"
                onClick={() =>
                  setError(
                    "Please contact your shop administrator to reset your password.",
                  )
                }
              >
                Forgot password?
              </button>
            </div>
            {error && <div className="error-box">{error}</div>}
            <button className="sign-in" disabled={busy}>
              {busy ? "Signing in…" : "Sign In"} <ArrowUpRight size={18} />
            </button>
          </form>
          <div className="secure-note">
            <ShieldCheck size={16} /> Your shop information is protected
          </div>
        </div>
      </section>
      <div className="login-footer">
        <span>© {new Date().getFullYear()} ShopDesk</span>
        <span>
          Built for family businesses <i /> Proudly developed by{" "}
          <a
            className="footer-brand"
            href="https://zntech.tech"
            target="_blank"
            rel="noopener noreferrer"
          >
            zntech.tech
          </a>
        </span>
      </div>
    </div>
  );
}
const GALLERY_SLIDES = [
  "/assets/gallery-shop.jpg",
  "/assets/gallery-counter.jpg",
  "/assets/gallery-drinks.jpg",
  "/assets/gallery-biscuits.jpg",
  "/assets/gallery-alcohol.jpg",
  "/assets/gallery-clothes.jpg",
  "/assets/gallery-produce.jpg",
  "/assets/gallery-household.jpg",
  "/assets/gallery-delivery.jpg",
  "/assets/gallery-shelves.jpg",
];
function GalleryBackdrop({ tone = "landing" }: { tone?: "landing" | "auth" }) {
  const [slide, setSlide] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(
      () => setSlide((current) => (current + 1) % GALLERY_SLIDES.length),
      6000,
    );
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className={`gallery ${tone}`}>
      <div className="gallery-stage">
        {GALLERY_SLIDES.map((src, index) => (
          <div
            key={src}
            className={`gallery-slide ${index === slide ? "active" : ""}`}
          >
            <img src={src} alt="" draggable={false} />
          </div>
        ))}
      </div>
      <div className="gallery-veil" />
      <div className="gallery-depth">
        <span className="ring r1" />
        <span className="ring r2" />
        <span className="ring r3" />
      </div>
      <div className="gallery-dots">
        {GALLERY_SLIDES.map((src, index) => (
          <i key={src} className={index === slide ? "on" : ""} />
        ))}
      </div>
    </div>
  );
}
function Landing({ onEnter }: { onEnter: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const items = Array.from(
      root.querySelectorAll<HTMLElement>("[data-reveal]"),
    );
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("in");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.14, rootMargin: "0px 0px -40px 0px" },
    );
    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, []);
  function tilt(event: React.PointerEvent<HTMLDivElement>) {
    const root = rootRef.current;
    if (!root || window.matchMedia("(pointer: coarse)").matches) return;
    const box = root.getBoundingClientRect();
    root.style.setProperty(
      "--mx",
      String((event.clientX - box.left) / box.width - 0.5),
    );
    root.style.setProperty(
      "--my",
      String((event.clientY - box.top) / box.height - 0.5),
    );
  }
  const features = [
    {
      icon: <ShoppingCart size={20} />,
      title: "Point of Sale",
      tag: "Checkout",
      text: "Search a product, build the cart and take payment. Stock is deducted in the same database transaction as the sale.",
    },
    {
      icon: <Package size={20} />,
      title: "Inventory",
      tag: "Stock",
      text: "SKUs, buying and selling prices, reorder levels, and a low stock list you can turn into a shopping list.",
    },
    {
      icon: <Truck size={20} />,
      title: "Purchases and costing",
      tag: "Suppliers",
      text: "Receive a delivery and let weighted average costing keep the margin on every item correct.",
    },
    {
      icon: <Wallet size={20} />,
      title: "Cash shifts",
      tag: "Reconciliation",
      text: "Open with a float, close with a count. Expected cash, variance and manager approval are all recorded.",
    },
    {
      icon: <ChartNoAxesCombined size={20} />,
      title: "Reports and exports",
      tag: "Exports",
      text: "Daily sales, product performance and restock lists, exported to Excel, Word or PDF.",
    },
    {
      icon: <Users size={20} />,
      title: "Team and roles",
      tag: "Access",
      text: "Separate logins for the administrator, shop manager and cashier. No shared passwords on the shop floor.",
    },
  ];
  const steps = [
    {
      title: "Stock in",
      text: "Add products or receive a purchase. Quantities and average costs update immediately.",
    },
    {
      title: "Sell all day",
      text: "The cashier opens a shift, records sales and stock drops in real time on every device.",
    },
    {
      title: "Close and review",
      text: "Count the cash, approve the shift and export the day's report for the family records.",
    },
  ];
  return (
    <div className="landing" ref={rootRef} onPointerMove={tilt}>
      <div className="landing-bg" aria-hidden="true">
        <GalleryBackdrop tone="landing" />
        <div className="glow-line" />
      </div>

      <header className="land-nav">
        <div className="brand light land-brand">
          <div className="brand-mark">
            <ShoppingCart size={22} />
          </div>
          <div>
            <b>
              Shop<span>Desk</span>
            </b>
            <small>Manage. Grow. Succeed.</small>
          </div>
        </div>
        <nav className="land-links" aria-label="Landing sections">
          <a href="#features">Features</a>
          <a href="#workflow">How it works</a>
          <a href="#why">Why ShopDesk</a>
        </nav>
        <button type="button" className="land-cta small" onClick={onEnter}>
          Sign in <ArrowRight size={15} />
        </button>
      </header>

      <main className="land-main">
        <section className="land-hero">
          <div className="land-copy">
            <h1>
              Run your shop.
              <br />
              <em>Own the numbers.</em>
            </h1>
            <p className="land-lede">
              Sales, stock, cash shifts, expenses and reports in one place.
              Built for the till, the phone and the tablet on the counter.
            </p>
            <div className="land-actions">
              <button type="button" className="land-cta" onClick={onEnter}>
                Enter the workspace <ArrowRight size={17} />
              </button>
              <a className="land-ghost" href="#features">
                See the modules
              </a>
            </div>
            <div className="land-facts">
              <span>
                <ShieldCheck size={15} /> Role based access
              </span>
              <span>
                <Layers size={15} /> PostgreSQL ready
              </span>
              <span>
                <Smartphone size={15} /> Installs as an app
              </span>
            </div>
          </div>

          <div className="land-scene">
            <div className="hero-3d">
              <div className="hero-float">
                <div className="photo-stack">
                  <figure className="ps-card ps-back">
                    <img
                      src="/assets/gallery-shelves.jpg"
                      alt="Shop shelves stocked with groceries"
                      draggable={false}
                    />
                  </figure>
                  <figure className="ps-card ps-mid">
                    <img
                      src="/assets/gallery-drinks.jpg"
                      alt="Drinks fridge in a family shop"
                      draggable={false}
                    />
                  </figure>
                  <figure className="ps-card ps-front">
                    <img
                      src="/assets/gallery-counter.jpg"
                      alt="Shop counter with a till and cash box"
                      draggable={false}
                    />
                  </figure>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="land-section">
          <div className="section-head" data-reveal>
            <h2>Six screens, one source of truth.</h2>
            <p>
              A sale, a delivery and an expense all write to the same database,
              so the numbers cannot drift apart.
            </p>
          </div>
          <div className="feature-grid">
            {features.map((feature, index) => (
              <article
                className="feature-card"
                data-reveal
                key={feature.title}
                style={{ animationDelay: `${index * 70}ms` }}
              >
                <span className="feature-icon">{feature.icon}</span>
                <b>{feature.title}</b>
                <p>{feature.text}</p>
                <span className="feature-tag">{feature.tag}</span>
              </article>
            ))}
          </div>
        </section>

        <section id="workflow" className="land-section">
          <div className="section-head" data-reveal>
            <h2>From delivery to daily takings.</h2>
          </div>
          <div className="step-grid">
            {steps.map((step, index) => (
              <div
                className="step-card"
                data-reveal
                key={step.title}
                style={{ animationDelay: `${index * 90}ms` }}
              >
                <span className="step-num">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <b>{step.title}</b>
                <p>{step.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="why" className="land-section">
          <div className="why-panel" data-reveal>
            <div className="why-copy">
              <h2>Built to grow past the kitchen table.</h2>
              <p>
                Start on SQLite for evaluation. Move to PostgreSQL when a second
                cashier logs in, and run behind HTTPS with role based access.
              </p>
              <ul>
                <li>
                  <CheckCircle2 size={16} /> Administrator, manager and cashier
                  roles
                </li>
                <li>
                  <CheckCircle2 size={16} /> Weighted-average purchase costing
                </li>
                <li>
                  <CheckCircle2 size={16} /> Cash shift reconciliation and
                  variance
                </li>
                <li>
                  <CheckCircle2 size={16} /> Excel, Word and PDF reports
                </li>
              </ul>
              <button type="button" className="land-cta" onClick={onEnter}>
                Open ShopDesk <ArrowRight size={17} />
              </button>
            </div>

          </div>
        </section>

        <section className="land-cta-band" data-reveal>
          <h2>The shop deserves better than a notebook.</h2>
          <p>Sign in and see today's numbers in under a minute.</p>
          <button type="button" className="land-cta" onClick={onEnter}>
            Launch ShopDesk <ArrowRight size={17} />
          </button>
        </section>
      </main>

      <footer className="land-footer">
        <span>
          © {new Date().getFullYear()} ShopDesk · Proudly developed by{" "}
          <a
            className="footer-brand"
            href="https://zntech.tech"
            target="_blank"
            rel="noopener noreferrer"
          >
            zntech.tech
          </a>
        </span>
        <span>Manage. Grow. Succeed.</span>
      </footer>
    </div>
  );
}
function useData<T>(
  request: (p: string) => Promise<any>,
  path: string,
  refresh = 0,
) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    if (!path) {
      setLoading(false);
      return;
    }
    setLoading(true);
    request(path)
      .then((x) => {
        if (live) {
          setData(x);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [path, refresh]);
  return { data, error, loading, setData };
}
function PageTitle({
  title,
  sub,
  action,
}: {
  title: string;
  sub: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      {action}
    </div>
  );
}
function Dashboard({
  request,
  go,
}: {
  request: (p: string) => Promise<any>;
  go: (p: string) => void;
}) {
  const { data: s } = useData<any>(request, "/reports/summary"),
    { data: products } = useData<Product[]>(request, "/products"),
    { data: sales } = useData<any[]>(request, "/sales?limit=6"),
    { data: chart } = useData<any[]>(request, "/reports/daily?days=7");
  const low = (products || []).filter((p) => p.quantity <= p.reorder_level);
  return (
    <>
      <PageTitle
        title="Good day. Here's your shop."
        sub="A clear picture of what's happening in your business today."
        action={
          <div className="date-pill">
            <Clock3 size={15} />
            {new Date().toLocaleDateString("en-ZM", {
              weekday: "long",
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </div>
        }
      />
      <div className="stat-grid">
        <Stat
          icon={<Wallet />}
          label="Sales today"
          value={money(s?.today_sales || 0)}
          trend="Today's revenue"
          tone="green"
        />
        <Stat
          icon={<ChartNoAxesCombined />}
          label="Estimated profit"
          value={money(s?.today_profit || 0)}
          trend="After recorded expenses"
          tone="blue"
        />
        <Stat
          icon={<Package />}
          label="Stock value"
          value={money(s?.stock_value || 0)}
          trend={`${s?.products || 0} active products`}
          tone="violet"
        />
        <Stat
          icon={<AlertTriangle />}
          label="Low stock alerts"
          value={s?.low_stock || 0}
          trend="Products to replenish"
          tone="amber"
        />
      </div>
      <div className="dashboard-grid">
        <section className="panel chart-panel">
          <div className="panel-head">
            <div>
              <h3>Sales performance</h3>
              <p>Recorded sales over the last 7 days</p>
            </div>
            <span className="tag positive">Live records</span>
          </div>
          <div className="chart">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chart || []}>
                <defs>
                  <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#13a66b" stopOpacity={0.25} />
                    <stop offset="100%" stopColor="#13a66b" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="#edf1f5"
                />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: "#8491a4" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "#8491a4" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip formatter={(v: any) => money(v)} />
                <Area
                  type="monotone"
                  dataKey="sales"
                  stroke="#0c9b64"
                  strokeWidth={3}
                  fill="url(#salesFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="panel quick-panel">
          <div className="panel-head">
            <div>
              <h3>Quick actions</h3>
              <p>Common shop activities</p>
            </div>
          </div>
          <div className="quick-actions">
            <button onClick={() => go("Point of Sale")}>
              <span className="qa-green">
                <ShoppingCart />
              </span>
              <b>New sale</b>
              <small>Open checkout</small>
            </button>
            <button onClick={() => go("Inventory")}>
              <span className="qa-blue">
                <Package />
              </span>
              <b>Add product</b>
              <small>Manage stock</small>
            </button>
            <button onClick={() => go("Expenses")}>
              <span className="qa-amber">
                <Receipt />
              </span>
              <b>Record expense</b>
              <small>Track spending</small>
            </button>
            <button onClick={() => go("Reports")}>
              <span className="qa-purple">
                <ChartNoAxesCombined />
              </span>
              <b>View reports</b>
              <small>Business insights</small>
            </button>
          </div>
        </section>
      </div>
      <div className="bottom-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Recent transactions</h3>
              <p>Your latest recorded sales</p>
            </div>
            <button className="text-action" onClick={() => go("Reports")}>
              View reports <ArrowUpRight size={14} />
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Receipt</th>
                  <th>Payment</th>
                  <th>Date</th>
                  <th className="right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {(sales || []).map((x) => (
                  <tr key={x.id}>
                    <td>
                      <b>{x.receipt_no}</b>
                    </td>
                    <td>
                      <span className="tag">{x.payment_method}</span>
                    </td>
                    <td>{new Date(x.created_at + "Z").toLocaleString()}</td>
                    <td className="right strong">{money(x.total)}</td>
                  </tr>
                ))}
                {!sales?.length && (
                  <tr>
                    <td colSpan={4} className="empty">
                      No sales recorded yet. Start with a new sale.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
        <section className="panel low-panel">
          <div className="panel-head">
            <div>
              <h3>Stock attention</h3>
              <p>Items at or below reorder level</p>
            </div>
            <span className="count-badge">{low.length}</span>
          </div>
          {low.slice(0, 5).map((p) => (
            <div className="low-item" key={p.id}>
              <div className="product-avatar">
                <Package size={17} />
              </div>
              <div>
                <b>{p.name}</b>
                <small>{p.sku}</small>
              </div>
              <span className="low-qty">{p.quantity} left</span>
            </div>
          ))}
          {!low.length && (
            <div className="empty">All stock levels look healthy.</div>
          )}
        </section>
      </div>
    </>
  );
}
function Stat({
  icon,
  label,
  value,
  trend,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  trend: string;
  tone: string;
}) {
  return (
    <div className="stat-card">
      <div className={`stat-icon ${tone}`}>{icon}</div>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-trend">{trend}</div>
    </div>
  );
}
function Inventory({
  request,
  admin,
}: {
  request: (p: string, o?: any) => Promise<any>;
  admin: boolean;
}) {
  const [refresh, setRefresh] = useState(0),
    {
      data: products,
      error,
      loading,
    } = useData<Product[]>(request, "/products", refresh),
    [query, setQuery] = useState(""),
    [open, setOpen] = useState(false),
    [edit, setEdit] = useState<Product | null>(null),
    [msg, setMsg] = useState("");
  const filtered = (products || []).filter((p) =>
    (p.name + p.sku + p.category).toLowerCase().includes(query.toLowerCase()),
  );
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      body = {
        name: f.get("name"),
        sku: f.get("sku"),
        category: f.get("category"),
        unit: f.get("unit"),
        cost_price: Number(f.get("cost_price")),
        selling_price: Number(f.get("selling_price")),
        quantity: Number(f.get("quantity")),
        reorder_level: Number(f.get("reorder_level")),
      };
    try {
      await request(edit ? `/products/${edit.id}` : "/products", {
        method: edit ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      setOpen(false);
      setEdit(null);
      setRefresh((x) => x + 1);
      setMsg("Product saved successfully");
    } catch (e: any) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <PageTitle
        title="Inventory"
        sub="Manage your products, prices and stock levels."
        action={
          admin ? (
            <button
              className="primary-btn"
              onClick={() => {
                setEdit(null);
                setOpen(true);
              }}
            >
              <Plus size={17} /> Add product
            </button>
          ) : null
        }
      />
      <div className="panel">
        <div className="toolbar">
          <div className="searchbox">
            <Search size={17} />
            <input
              placeholder="Search products, SKU or category…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <span className="muted">{filtered.length} products</span>
        </div>
        {error && <div className="error-box">{error}</div>}
        {loading ? (
          <div className="empty">Loading inventory…</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU</th>
                  <th>Category</th>
                  <th>Cost price</th>
                  <th>Selling price</th>
                  <th>Quantity</th>
                  <th>Status</th>
                  {admin && <th></th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="table-product">
                        <span className="product-avatar">
                          <Package size={17} />
                        </span>
                        <b>{p.name}</b>
                      </div>
                    </td>
                    <td>{p.sku}</td>
                    <td>{p.category}</td>
                    <td>{money(p.cost_price)}</td>
                    <td className="strong">{money(p.selling_price)}</td>
                    <td>
                      {p.quantity} {p.unit}
                    </td>
                    <td>
                      <span
                        className={`status ${p.quantity <= p.reorder_level ? "warning" : "good"}`}
                      >
                        {p.quantity <= p.reorder_level
                          ? "Low stock"
                          : "In stock"}
                      </span>
                    </td>
                    {admin && (
                      <td>
                        <button
                          className="small-action"
                          onClick={() => {
                            setEdit(p);
                            setOpen(true);
                          }}
                        >
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length && (
              <div className="empty">No products match your search.</div>
            )}
          </div>
        )}
      </div>
      {msg && <div className="inline-message">{msg}</div>}
      {open && (
        <Modal
          title={edit ? "Edit product" : "Add a product"}
          close={() => setOpen(false)}
        >
          <form className="form-grid" onSubmit={save}>
            <Field
              name="name"
              label="Product name"
              required
              defaultValue={edit?.name}
            />
            <Field
              name="sku"
              label="SKU / Barcode"
              required
              defaultValue={edit?.sku}
            />
            <Field
              name="category"
              label="Category"
              defaultValue={edit?.category || "General"}
            />
            <Field
              name="unit"
              label="Unit"
              defaultValue={edit?.unit || "each"}
            />
            <Field
              name="cost_price"
              label="Buying price (ZMW)"
              type="number"
              defaultValue={edit?.cost_price ?? 0}
            />
            <Field
              name="selling_price"
              label="Selling price (ZMW)"
              type="number"
              defaultValue={edit?.selling_price ?? 0}
            />
            {!edit && (
              <Field
                name="quantity"
                label="Opening quantity"
                type="number"
                defaultValue={0}
              />
            )}
            <Field
              name="reorder_level"
              label="Low-stock threshold"
              type="number"
              defaultValue={edit?.reorder_level ?? 5}
            />
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button className="primary-btn">Save product</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
function Purchases({
  request,
  admin,
}: {
  request: (p: string, o?: any) => Promise<any>;
  admin: boolean;
}) {
  const { data: products } = useData<Product[]>(request, "/products"),
    [product, setProduct] = useState(""),
    [qty, setQty] = useState("1"),
    [cost, setCost] = useState("0"),
    [supplier, setSupplier] = useState(""),
    [msg, setMsg] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await request("/purchases", {
        method: "POST",
        body: JSON.stringify({
          supplier: supplier || "Walk-in supplier",
          items: [
            {
              product_id: Number(product),
              quantity: Number(qty),
              unit_cost: Number(cost),
            },
          ],
        }),
      });
      setMsg(
        `Purchase recorded. Total ${money(r.total)}. Stock has been updated.`,
      );
    } catch (e: any) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <PageTitle
        title="Purchases"
        sub="Receive stock and keep your buying costs up to date."
      />
      <div className="panel narrow-panel">
        <div className="panel-head">
          <div>
            <h3>Record a stock purchase</h3>
            <p>Received quantities are added to inventory automatically.</p>
          </div>
          <Truck className="panel-symbol" />
        </div>
        {!admin ? (
          <div className="empty">
            Manager permission is required to record purchases.
          </div>
        ) : (
          <form className="stack-form" onSubmit={submit}>
            <label>Supplier name</label>
            <input
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="e.g. Wholesale supplier"
            />
            <label>Product</label>
            <select
              required
              value={product}
              onChange={(e) => {
                setProduct(e.target.value);
                const p = products?.find(
                  (x) => x.id === Number(e.target.value),
                );
                if (p) setCost(String(p.cost_price));
              }}
            >
              <option value="">Choose a product</option>
              {products?.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name} · current stock {p.quantity}
                </option>
              ))}
            </select>
            <div className="form-grid">
              <Field
                name="qty"
                label="Quantity received"
                type="number"
                value={qty}
                onChange={setQty}
              />
              <Field
                name="cost"
                label="Unit buying price (ZMW)"
                type="number"
                value={cost}
                onChange={setCost}
              />
            </div>
            <div className="purchase-total">
              <span>Purchase total</span>
              <b>{money(Number(qty) * Number(cost))}</b>
            </div>
            <button className="primary-btn">
              Record purchase <ArrowUpRight size={16} />
            </button>
          </form>
        )}
      </div>
      {msg && <div className="inline-message">{msg}</div>}
    </>
  );
}
function Expenses({
  request,
}: {
  request: (p: string, o?: any) => Promise<any>;
}) {
  const [refresh, setRefresh] = useState(0),
    { data: items } = useData<any[]>(request, "/expenses", refresh),
    [msg, setMsg] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await request("/expenses", {
        method: "POST",
        body: JSON.stringify({
          title: f.get("title"),
          category: f.get("category"),
          amount: Number(f.get("amount")),
          note: f.get("note"),
        }),
      });
      e.currentTarget.reset();
      setRefresh((x) => x + 1);
      setMsg("Expense recorded");
    } catch (e: any) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <PageTitle
        title="Expenses"
        sub="Record the day-to-day costs of running your shop."
      />
      <div className="dashboard-grid expense-layout">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Record an expense</h3>
              <p>Keep your shop costs visible.</p>
            </div>
            <Receipt className="panel-symbol" />
          </div>
          <form className="stack-form" onSubmit={submit}>
            <Field
              name="title"
              label="Expense description"
              required
              placeholder="e.g. Transport to supplier"
            />
            <label>Category</label>
            <select name="category">
              <option>Transport</option>
              <option>Utilities</option>
              <option>Rent</option>
              <option>Wages</option>
              <option>Repairs</option>
              <option>Other</option>
            </select>
            <Field name="amount" label="Amount (ZMW)" type="number" required />
            <label>Notes (optional)</label>
            <textarea name="note" rows={3} placeholder="Add a note…" />
            <button className="primary-btn">Save expense</button>
          </form>
          {msg && <div className="inline-message">{msg}</div>}
        </section>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Recent expenses</h3>
              <p>Latest recorded shop costs</p>
            </div>
          </div>
          {items?.map((x) => (
            <div className="expense-row" key={x.id}>
              <div className="expense-icon">
                <Receipt size={17} />
              </div>
              <div>
                <b>{x.title}</b>
                <small>
                  {x.category} ·{" "}
                  {new Date(x.created_at + "Z").toLocaleDateString()}
                </small>
              </div>
              <strong>{money(x.amount)}</strong>
            </div>
          ))}
          {!items?.length && (
            <div className="empty">No expenses recorded yet.</div>
          )}
        </section>
      </div>
    </>
  );
}
function CustomersCredit({
  request,
  notify,
  isAdmin,
}: {
  request: (p: string, o?: any) => Promise<any>;
  notify: (s: string) => void;
  isAdmin: boolean;
}) {
  const { data: customers, setData: setCustomers } = useData<any[]>(request, "/customers");
  const { data: aging } = useData<any>(request, "/reports/credit-aging");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [limit, setLimit] = useState("");
  const [payCustId, setPayCustId] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("Cash");
  const [busy, setBusy] = useState(false);

  async function addCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const c = await request("/customers", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          credit_limit: limit ? Number(limit) : 0,
        }),
      });
      setCustomers((prev) => [...(prev || []), c]);
      setName("");
      setPhone("");
      setLimit("");
      notify(`Customer ${c.name} added`);
    } catch (err: any) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function recordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payCustId || !payAmount || Number(payAmount) <= 0) return;
    setBusy(true);
    try {
      const res = await request(`/customers/${payCustId}/payments`, {
        method: "POST",
        body: JSON.stringify({
          amount: Number(payAmount),
          payment_method: payMethod,
          note: "Credit repayment",
        }),
      });
      notify(`Payment recorded · Remaining balance: ${money(res.new_balance)}`);
      setPayAmount("");
      const updated = await request("/customers");
      setCustomers(updated);
    } catch (err: any) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ display: "grid", gap: "18px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
        <div>
          <h2>Customers & Credit Ledger</h2>
          <p className="muted">Track who owes the shop, credit limits, and repayments.</p>
        </div>
        {aging && (
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <span>Outstanding: <b>{money(aging.total_outstanding)}</b></span>
            <span>Over 30d: <b>{money(aging.buckets?.over_30_days || 0)}</b></span>
          </div>
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "16px" }}>
        <form onSubmit={addCustomer} className="panel" style={{ display: "grid", gap: "10px" }}>
          <h3>Add Customer</h3>
          <input placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} required />
          <input placeholder="Phone number" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <input type="number" min="0" step="0.01" placeholder="Credit limit (0 = unlimited)" value={limit} onChange={(e) => setLimit(e.target.value)} />
          <button className="checkout-btn" disabled={busy} type="submit">Save Customer</button>
        </form>

        <form onSubmit={recordPayment} className="panel" style={{ display: "grid", gap: "10px" }}>
          <h3>Record Credit Repayment</h3>
          <select value={payCustId} onChange={(e) => setPayCustId(e.target.value)} required>
            <option value="">Select customer…</option>
            {(customers || []).filter((c) => Number(c.outstanding_balance) > 0).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} — Owes {money(c.outstanding_balance)}
              </option>
            ))}
          </select>
          <input type="number" min="0.01" step="0.01" placeholder="Amount paid" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required />
          <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
            <option>Cash</option>
            <option>Mobile Money</option>
            <option>Card</option>
            <option>Bank Transfer</option>
          </select>
          <button className="checkout-btn" disabled={busy} type="submit">Record Payment</button>
        </form>
      </div>

      <div style={{ overflowX: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              <th>Customer</th>
              <th>Phone</th>
              <th>Credit Limit</th>
              <th>Outstanding Balance</th>
            </tr>
          </thead>
          <tbody>
            {(customers || []).map((c) => (
              <tr key={c.id}>
                <td><b>{c.name}</b></td>
                <td>{c.phone || "—"}</td>
                <td>{Number(c.credit_limit) > 0 ? money(c.credit_limit) : "Unlimited"}</td>
                <td style={{ color: Number(c.outstanding_balance) > 0 ? "#dc2626" : "inherit", fontWeight: 600 }}>
                  {money(c.outstanding_balance)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {isAdmin && (
        <small className="muted">Tip: Returns on credit sales automatically clear out the customer&apos;s balance.</small>
      )}
    </div>
  );
}
function POS({
  request,
  notify,
}: {
  request: (p: string, o?: any) => Promise<any>;
  notify: (s: string) => void;
}) {
  const { data: products } = useData<Product[]>(request, "/products"),
    { data: customers } = useData<any[]>(request, "/customers"),
    { data: shift, setData: setShift } = useData<any>(request, "/cash-shifts/current"),
    [cart, setCart] = useState<{ p: Product; q: number }[]>([]),
    [search, setSearch] = useState(""),
    [method, setMethod] = useState("Cash"),
    [customerId, setCustomerId] = useState(""),
    [amountPaid, setAmountPaid] = useState(""),
    [busy, setBusy] = useState(false),
    [shiftBusy, setShiftBusy] = useState(false),
    [floatValue, setFloatValue] = useState(""),
    [countedCash, setCountedCash] = useState("");
  const filtered = (products || []).filter(
    (p) =>
      (p.name + p.sku).toLowerCase().includes(search.toLowerCase()) &&
      p.quantity > 0,
  );
  const total = cart.reduce((a, x) => a + x.p.selling_price * x.q, 0);
  function add(p: Product) {
    setCart((c) => {
      const x = c.find((i) => i.p.id === p.id);
      return x
        ? c.map((i) =>
            i.p.id === p.id
              ? { ...i, q: Math.min(i.q + 1, Number(p.quantity)) }
              : i,
          )
        : [...c, { p, q: 1 }];
    });
  }
  async function checkout() {
    if (!cart.length) return;
    if (method === "Credit" && !customerId) {
      notify("Select a customer for credit sales.");
      return;
    }
    setBusy(true);
    try {
      const payload: any = {
        payment_method: method,
        items: cart.map((x) => ({ product_id: x.p.id, quantity: x.q })),
      };
      if (method === "Credit") {
        payload.customer_id = Number(customerId);
        payload.amount_paid = amountPaid ? Number(amountPaid) : 0;
      }
      const r = await request("/sales", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      notify(
        r.balance_due > 0
          ? `Credit sale · ${r.receipt_no} · Balance ${money(r.balance_due)}`
          : `Sale completed · ${r.receipt_no} · ${money(r.total)}`
      );
      setCart([]);
      setAmountPaid("");
    } catch (e: any) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function openShift() {
    if (!floatValue || Number(floatValue) < 0) {
      notify("Enter the opening cash float.");
      return;
    }
    setShiftBusy(true);
    try {
      const result = await request("/cash-shifts/open", {
        method: "POST",
        body: JSON.stringify({ opening_float: Number(floatValue), note: "Daily cashier shift" }),
      });
      setShift(result);
      setFloatValue("");
      notify("Cash shift opened");
    } catch (e: any) {
      notify(e.message);
    } finally {
      setShiftBusy(false);
    }
  }
  async function closeShift() {
    if (!shift || countedCash === "") return;
    setShiftBusy(true);
    try {
      const result = await request(`/cash-shifts/${shift.id}/close`, {
        method: "POST",
        body: JSON.stringify({ counted_cash: Number(countedCash), note: "End-of-shift count" }),
      });
      setShift(null);
      setCountedCash("");
      notify(`Shift closed · variance ${money(result.cash_variance)}`);
    } catch (e: any) {
      notify(e.message);
    } finally {
      setShiftBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        title="Point of Sale"
        sub="Build a sale, take payment and update stock in one step."
      />
      <div className="pos-layout">
        <section className="panel products-panel">
          <div className="toolbar">
            <div className="searchbox">
              <Search size={17} />
              <input
                placeholder="Search products…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <span className="muted">{filtered.length} available</span>
          </div>
          <div className="pos-products">
            {filtered.map((p) => (
              <button className="pos-product" key={p.id} onClick={() => add(p)}>
                <span className="pos-product-icon">
                  <Package size={24} />
                </span>
                <b>{p.name}</b>
                <small>
                  {p.quantity} {p.unit} available
                </small>
                <strong>{money(p.selling_price)}</strong>
              </button>
            ))}
          </div>
          {!filtered.length && (
            <div className="empty">No available products found.</div>
          )}
        </section>
        <section className="panel cart-panel">
          <div className="panel-head">
            <div>
              <h3>Current sale</h3>
              <p>{cart.reduce((a, x) => a + x.q, 0)} items in cart</p>
            </div>
            <button className="text-action" onClick={() => setCart([])}>
              Clear
            </button>
          </div>
          <div className="cart-items">
            {cart.map((x) => (
              <div className="cart-row" key={x.p.id}>
                <div className="product-avatar">
                  <Package size={16} />
                </div>
                <div className="cart-name">
                  <b>{x.p.name}</b>
                  <small>{money(x.p.selling_price)} each</small>
                </div>
                <div className="qty-control">
                  <button
                    onClick={() =>
                      setCart((c) =>
                        c
                          .map((i) =>
                            i.p.id === x.p.id ? { ...i, q: i.q - 1 } : i,
                          )
                          .filter((i) => i.q > 0),
                      )
                    }
                  >
                    <Minus size={13} />
                  </button>
                  <b>{x.q}</b>
                  <button onClick={() => add(x.p)}>
                    <Plus size={13} />
                  </button>
                </div>
                <strong>{money(x.p.selling_price * x.q)}</strong>
                <button
                  className="remove"
                  onClick={() =>
                    setCart((c) => c.filter((i) => i.p.id !== x.p.id))
                  }
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            {!cart.length && (
              <div className="cart-empty">
                <ShoppingCart size={34} />
                <b>Your cart is empty</b>
                <small>Select products to start a sale.</small>
              </div>
            )}
          </div>
          <div className="cart-summary">
            <div className="shift-control">
              <div>
                <span>Cash shift</span>
                <b className={shift ? "shift-open" : "shift-closed"}>
                  {shift ? "Open" : "Not opened"}
                </b>
              </div>
              {!shift ? (
                <div className="shift-action-row">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={floatValue}
                    onChange={(e) => setFloatValue(e.target.value)}
                    placeholder="Opening float"
                    aria-label="Opening cash float"
                  />
                  <button type="button" className="secondary-btn" disabled={shiftBusy} onClick={openShift}>
                    Open shift
                  </button>
                </div>
              ) : (
                <div className="shift-action-row">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={countedCash}
                    onChange={(e) => setCountedCash(e.target.value)}
                    placeholder="Counted cash"
                    aria-label="Counted physical cash"
                  />
                  <button type="button" className="secondary-btn" disabled={shiftBusy} onClick={closeShift}>
                    Close shift
                  </button>
                </div>
              )}
            </div>
            <div>
              <span>Subtotal</span>
              <b>{money(total)}</b>
            </div>
            <div>
              <span>Discount</span>
              <b>{money(0)}</b>
            </div>
            <div className="total-line">
              <span>Total due</span>
              <strong>{money(total)}</strong>
            </div>
            <label>Payment method</label>
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option>Cash</option>
              <option>Card</option>
              <option>Mobile Money</option>
              <option>Bank Transfer</option>
              <option>Credit</option>
            </select>
            {method === "Credit" && (
              <div style={{ display: "grid", gap: "8px", marginTop: "8px" }}>
                <label>Customer</label>
                <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">Select customer…</option>
                  {(customers || []).map((c: any) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Bal: {money(c.outstanding_balance)})
                    </option>
                  ))}
                </select>
                <label>Amount paid now (optional)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={amountPaid}
                  onChange={(e) => setAmountPaid(e.target.value)}
                />
              </div>
            )}
            <button
              className="checkout-btn"
              disabled={!cart.length || busy}
              onClick={checkout}
            >
              {busy ? "Processing…" : "Complete sale"}{" "}
              <ArrowUpRight size={17} />
            </button>
            <small className="checkout-note">
              <ShieldCheck size={13} /> Stock is deducted when the sale is
              confirmed.
            </small>
          </div>
        </section>
      </div>
    </>
  );
}
function Reports({ request }: { request: (p: string) => Promise<any> }) {
  const { data: s } = useData<any>(request, "/reports/summary"),
    { data: daily } = useData<any[]>(request, "/reports/daily?days=30"),
    { data: sales } = useData<any[]>(request, "/sales?limit=100"),
    { data: reorder } = useData<any>(request, "/reports/reorder"),
    { data: cashier } = useData<any>(request, "/reports/cashier-today");

  async function exportExcel() {
    const XLSX = await import("xlsx");
    const workbook = XLSX.utils.book_new();
    const summaryRows = [
      { Metric: "Report Date", Value: new Date().toLocaleString() },
      { Metric: "Sales Today", Value: Number(s?.today_sales || 0) },
      { Metric: "Estimated Profit", Value: Number(s?.today_profit || 0) },
      { Metric: "Expenses Today", Value: Number(s?.today_expenses || 0) },
      { Metric: "Stock Value", Value: Number(s?.stock_value || 0) },
      { Metric: "Shopping List Est. Cost", Value: Number(reorder?.estimated_total || 0) },
    ];
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summaryRows), "Executive Summary");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(sales || []), "Sales");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(reorder?.items || []), "Shopping List");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(daily || []), "Daily Sales");
    XLSX.writeFile(workbook, `ShopDesk-report-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  async function exportPdf() {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import("jspdf"),
      import("jspdf-autotable"),
    ]);
    const doc = new jsPDF();
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 28, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.text("ShopDesk Executive & Reorder Report", 14, 14);
    doc.setFontSize(9);
    doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 22);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.text(`Sales today: ${money(s?.today_sales || 0)}`, 14, 38);
    doc.text(`Estimated profit: ${money(s?.today_profit || 0)}`, 78, 38);
    doc.text(`Shopping cost: ${money(reorder?.estimated_total || 0)}`, 142, 38);

    autoTable(doc, {
      startY: 46,
      head: [["Item", "Available", "Buy Qty", "Unit Cost", "Estimated Cost"]],
      body: (reorder?.items || []).map((item: any) => [
        item.name,
        item.available,
        item.recommended_quantity,
        money(item.unit_cost),
        money(item.estimated_cost),
      ]),
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      styles: { fontSize: 9, cellPadding: 3 },
    });
    doc.save(`ShopDesk-report-${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  async function exportWord() {
    const { Document, Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType } = await import("docx");
    const rows = (reorder?.items || []).map((item: any, idx: number) =>
      new TableRow({
        children: [
          item.name,
          String(item.available),
          String(item.recommended_quantity),
          money(item.unit_cost),
          money(item.estimated_cost),
        ].map((value) =>
          new TableCell({
            shading: idx % 2 === 1 ? { type: ShadingType.CLEAR, fill: "F8FAFC" } : undefined,
            children: [new Paragraph({ children: [new TextRun({ text: String(value), size: 20 })] })],
          }),
        ),
      }),
    );
    const reportDocument = new Document({
      sections: [{
        children: [
          new Paragraph({ children: [new TextRun({ text: "ShopDesk Executive & Reorder Report", bold: true, size: 34, color: "0F172A" })] }),
          new Paragraph({ children: [new TextRun({ text: `Generated: ${new Date().toLocaleString()}`, size: 18, color: "64748B" })] }),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: `Sales today: ${money(s?.today_sales || 0)}   |   Estimated profit: ${money(s?.today_profit || 0)}   |   Shopping cost: ${money(reorder?.estimated_total || 0)}`, bold: true, size: 22 })] }),
          new Paragraph({ text: "" }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: ["Item", "Available", "Buy Qty", "Unit Cost", "Estimated Cost"].map((value) =>
                  new TableCell({
                    shading: { type: ShadingType.CLEAR, fill: "0F172A" },
                    children: [new Paragraph({ children: [new TextRun({ text: value, bold: true, color: "FFFFFF", size: 20 })] })],
                  }),
                ),
              }),
              ...rows,
            ],
          }),
        ],
      }],
    });
    const blob = await Packer.toBlob(reportDocument);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ShopDesk-shopping-list-${new Date().toISOString().slice(0, 10)}.docx`;
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <>
      <PageTitle
        title="Reports & insights"
        sub="Understand sales, profit estimates and shop activity."
        action={
          <div className="report-actions">
            <button className="secondary-btn" type="button" onClick={exportExcel}>
              <Download size={16} /> Excel
            </button>
            <button className="secondary-btn" type="button" onClick={exportWord}>
              <Download size={16} /> Word
            </button>
            <button className="secondary-btn" type="button" onClick={exportPdf}>
              <Download size={16} /> PDF
            </button>
          </div>
        }
      />
      <div className="stat-grid">
        <Stat
          icon={<Wallet />}
          label="Today's sales"
          value={money(s?.today_sales || 0)}
          trend="Gross sales"
          tone="green"
        />
        <Stat
          icon={<ChartNoAxesCombined />}
          label="Estimated profit"
          value={money(s?.today_profit || 0)}
          trend="Sales less costs and expenses"
          tone="blue"
        />
        <Stat
          icon={<Receipt />}
          label="Today's expenses"
          value={money(s?.today_expenses || 0)}
          trend="Recorded expenses"
          tone="amber"
        />
        <Stat
          icon={<ShoppingCart />}
          label="Transactions today"
          value={String(s?.transactions || 0)}
          trend="Completed sales"
          tone="violet"
        />
      </div>
      <section className="panel chart-panel">
        <div className="panel-head">
          <div>
            <h3>Daily sales</h3>
            <p>Sales totals by day (up to 30 days)</p>
          </div>
        </div>
        <div className="chart tall">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={daily || []}>
              <defs>
                <linearGradient id="reportFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#13a66b" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="#13a66b" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#edf1f5"
              />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: any) => money(v)} />
              <Area
                type="monotone"
                dataKey="sales"
                stroke="#0c9b64"
                fill="url(#reportFill)"
                strokeWidth={3}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="panel shopping-report">
        <div className="panel-head">
          <div>
            <h3>Shopping list</h3>
            <p>Products below reorder level with estimated buying cost</p>
          </div>
          <span className="tag positive">
            {money(reorder?.estimated_total || 0)}
          </span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th className="right">Available</th>
                <th className="right">Recommended buy</th>
                <th className="right">Estimated cost</th>
              </tr>
            </thead>
            <tbody>
              {reorder?.items?.map((item: any) => (
                <tr key={item.product_id}>
                  <td><b>{item.name}</b><small className="table-subtitle">{item.sku}</small></td>
                  <td className="right">{item.available}</td>
                  <td className="right strong">{item.recommended_quantity}</td>
                  <td className="right strong">{money(item.estimated_cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!reorder?.items?.length && (
            <div className="empty">All stocked items are above their reorder level.</div>
          )}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Cashier accountability today</h3>
            <p>Sales recorded for the signed-in cashier or all cashiers for managers</p>
          </div>
          <span className="tag positive">
            {cashier?.transactions || 0} transactions
          </span>
        </div>
        <div className="cashier-summary">
          <div>
            <small>Recorded sales</small>
            <b>{money(cashier?.sales_total || 0)}</b>
          </div>
          {(cashier?.by_payment_method || []).map((payment: any) => (
            <div key={payment.method}>
              <small>{payment.method}</small>
              <b>{money(payment.amount)}</b>
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Sales history</h3>
            <p>Most recent 100 transactions</p>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Receipt</th>
                <th>Date</th>
                <th>Payment</th>
                <th className="right">Total</th>
              </tr>
            </thead>
            <tbody>
              {sales?.map((x) => (
                <tr key={x.id}>
                  <td>
                    <b>{x.receipt_no}</b>
                  </td>
                  <td>{new Date(x.created_at + "Z").toLocaleString()}</td>
                  <td>{x.payment_method}</td>
                  <td className="right strong">{money(x.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!sales?.length && <div className="empty">No sales available.</div>}
        </div>
      </section>
    </>
  );
}
function Team({
  request,
  admin,
}: {
  request: (p: string, o?: any) => Promise<any>;
  admin: boolean;
}) {
  const [refresh, setRefresh] = useState(0),
    { data: users } = useData<any[]>(request, "/users", refresh),
    [msg, setMsg] = useState("");
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await request("/users", {
        method: "POST",
        body: JSON.stringify({
          username: f.get("username"),
          full_name: f.get("full_name"),
          password: f.get("password"),
          role: f.get("role"),
        }),
      });
      setRefresh((x) => x + 1);
      setMsg("User created");
    } catch (e: any) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <PageTitle
        title="Team & access"
        sub="Manage who can access your shop workspace."
      />
      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>Shop users</h3>
            <p>Accounts and assigned access roles</p>
          </div>
        </div>
        {users?.map((u) => (
          <div className="team-row" key={u.id}>
            <div className="avatar">
              {u.full_name
                .split(" ")
                .map((x: string) => x[0])
                .slice(0, 2)
                .join("")}
            </div>
            <div>
              <b>{u.full_name}</b>
              <small>@{u.username}</small>
            </div>
            <span className="tag">{u.role}</span>
            <span className={`status ${u.active ? "good" : "warning"}`}>
              {u.active ? "Active" : "Disabled"}
            </span>
          </div>
        ))}
        {!users?.length && <div className="empty">No users available.</div>}
      </section>
      {admin && (
        <section className="panel user-create">
          <div className="panel-head">
            <div>
              <h3>Create team account</h3>
              <p>Give each person their own login.</p>
            </div>
          </div>
          <form className="form-grid" onSubmit={add}>
            <Field name="full_name" label="Full name" required />
            <Field name="username" label="Username" required />
            <Field
              name="password"
              label="Temporary password (8+ characters)"
              required
            />
            <label>
              Role
              <select name="role">
                <option value="cashier">Cashier</option>
                <option value="manager">Manager</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            <div className="modal-actions">
              <button className="primary-btn">Create account</button>
            </div>
          </form>
          {msg && <div className="inline-message">{msg}</div>}
        </section>
      )}
    </>
  );
}
function Field({
  name,
  label,
  type = "text",
  defaultValue,
  required,
  placeholder,
  value,
  onChange,
}: {
  name: string;
  label: string;
  type?: string;
  defaultValue?: any;
  required?: boolean;
  placeholder?: string;
  value?: string;
  onChange?: (s: string) => void;
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type}
        step={type === "number" ? "0.01" : undefined}
        min={type === "number" ? "0" : undefined}
        defaultValue={defaultValue}
        value={value}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        required={required}
        placeholder={placeholder}
      />
    </label>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div className="modal">
        <div className="modal-head">
          <h3>{title}</h3>
          <button onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
function SettingsPage({
  theme,
  setTheme,
  installAvailable,
  installed,
  onInstall,
  request,
  refreshNotifications,
  isSystemAdmin,
}: {
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  installAvailable: boolean;
  installed: boolean;
  onInstall: () => void;
  request: (path: string, options?: RequestInit) => Promise<any>;
  refreshNotifications: () => Promise<void>;
  isSystemAdmin?: boolean;
}) {
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [pushState, setPushState] = useState<
    "loading" | "unsupported" | "unconfigured" | "blocked" | "off" | "on"
  >("loading");
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState("");
  const pushSupported =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  async function loadPushState() {
    if (!pushSupported) {
      setPushState("unsupported");
      return;
    }
    try {
      const config = await request("/notifications/config");
      if (!config.enabled) {
        setPushState("unconfigured");
        return;
      }
      if (Notification.permission === "denied") {
        setPushState("blocked");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      setPushState(subscription ? "on" : "off");
    } catch {
      setPushState("unsupported");
    }
  }
  async function enablePush() {
    setPushBusy(true);
    setPushMessage("");
    try {
      const config = await request("/notifications/config");
      if (!config.enabled || !config.public_key)
        throw new Error(
          "Push notifications are not configured on the server yet. Add the VAPID keys and try again.",
        );
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushState("blocked");
        throw new Error(
          "Notifications are blocked. Allow them for this site in your browser settings, then try again.",
        );
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ||
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.public_key),
        }));
      const json = subscription.toJSON() as {
        endpoint?: string;
        keys?: { p256dh?: string; auth?: string };
      };
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth)
        throw new Error("This browser did not return a usable push subscription.");
      await request("/notifications/subscribe", {
        method: "POST",
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      setPushState("on");
      setPushMessage(
        "Push notifications are on. Stock alerts will reach this device even when ShopDesk is closed.",
      );
    } catch (err: any) {
      setPushMessage(err.message || "Could not enable notifications.");
    } finally {
      setPushBusy(false);
    }
  }
  async function disablePush() {
    setPushBusy(true);
    setPushMessage("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await request("/notifications/unsubscribe", {
          method: "POST",
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        }).catch(() => undefined);
        await subscription.unsubscribe();
      }
      setPushState("off");
      setPushMessage("Push notifications are off on this device.");
    } catch {
      setPushMessage("Could not turn notifications off. Try again.");
    } finally {
      setPushBusy(false);
    }
  }
  async function sendTestPush() {
    setPushBusy(true);
    setPushMessage("");
    try {
      await request("/notifications/test", { method: "POST", body: "{}" });
      await refreshNotifications();
      setPushMessage(
        "Test sent. It appears in the bell menu; a system notification appears if push is enabled.",
      );
    } catch (err: any) {
      setPushMessage(err.message || "Could not send the test notification.");
    } finally {
      setPushBusy(false);
    }
  }
  useEffect(() => {
    void loadPushState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pushStatusText = {
    loading: "Checking this device…",
    unsupported: "This browser does not support push notifications.",
    unconfigured: "The server has no VAPID keys yet, so push is unavailable.",
    blocked: "Notifications are blocked for this site in your browser.",
    off: "Off on this device. Turn it on to get stock alerts.",
    on: "On. This device receives stock alerts.",
  }[pushState];
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  async function changePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setPasswordBusy(true);
    setPasswordMessage("");
    try {
      await request("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          current_password: data.get("current_password"),
          new_password: data.get("new_password"),
        }),
      });
      form.reset();
      setPasswordMessage("Password updated. Use it the next time you sign in.");
    } catch (err: any) {
      setPasswordMessage(err.message);
    } finally {
      setPasswordBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        title="Workspace settings"
        sub="Personalise the ShopDesk workspace on this device."
      />
      <section className="panel narrow-panel">
        <div className="panel-head">
          <div>
            <h3>Appearance</h3>
            <p>Choose a light or dark workspace.</p>
          </div>
        </div>
        <div className="theme-options" role="radiogroup" aria-label="Appearance">
          <button
            type="button"
            className={theme === "light" ? "active" : ""}
            onClick={() => setTheme("light")}
            role="radio"
            aria-checked={theme === "light"}
          >
            <Sun size={18} /> Light
          </button>
          <button
            type="button"
            className={theme === "dark" ? "active" : ""}
            onClick={() => setTheme("dark")}
            role="radio"
            aria-checked={theme === "dark"}
          >
            <Moon size={18} /> Dark
          </button>
        </div>
      </section>
            <section className="panel narrow-panel">
        <div className="panel-head">
          <div>
            <h3>Account security</h3>
            <p>Change the password for your own account.</p>
          </div>
          <ShieldCheck className="panel-symbol" />
        </div>
        <form className="stack-form" onSubmit={changePassword}>
          <label>
            Current password
            <input
              name="current_password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <label>
            New password
            <input
              name="new_password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              required
            />
          </label>
          <p className="install-hint">
            Use at least 10 characters with letters and numbers. Changing the
            password signs you out everywhere after your current session
            expires.
          </p>
          <div className="modal-actions">
            <button className="primary-btn" disabled={passwordBusy}>
              {passwordBusy ? "Updating…" : "Update password"}
            </button>
          </div>
        </form>
        {passwordMessage && (
          <div className="inline-message">{passwordMessage}</div>
        )}
      </section>
      <section className="panel narrow-panel">
        <div className="panel-head">
          <div>
            <h3>Notifications</h3>
            <p>
              In-app alerts and push notifications for stock and cash events.
            </p>
          </div>
          <Bell className="panel-symbol" />
        </div>
        <div className={`install-state ${pushState === "on" ? "is-on" : ""}`}>
          {pushState === "on" ? <CheckCircle2 size={18} /> : <Bell size={18} />}
          <div>
            <b>
              {pushState === "on"
                ? "Push enabled"
                : pushState === "unconfigured"
                  ? "Not configured"
                  : "Device notifications"}
            </b>
            <small>{pushStatusText}</small>
          </div>
        </div>
        <div className="modal-actions push-actions">
          {pushState === "off" && (
            <button
              type="button"
              className="primary-btn"
              onClick={() => void enablePush()}
              disabled={pushBusy}
            >
              {pushBusy ? "Enabling…" : "Enable notifications"}
            </button>
          )}
          {pushState === "on" && (
            <button
              type="button"
              className="secondary-btn"
              onClick={() => void disablePush()}
              disabled={pushBusy}
            >
              {pushBusy ? "Working…" : "Turn off on this device"}
            </button>
          )}
          {pushState === "blocked" && (
            <p className="install-hint">
              {isIOS
                ? "On iPhone or iPad, install ShopDesk to the home screen first, then allow notifications in iOS Settings › Notifications › ShopDesk."
                : "Open the site settings for this address in your browser, set Notifications to Allow, then reload ShopDesk."}
            </p>
          )}
          {pushState === "unsupported" && (
            <p className="install-hint">
              Use Chrome, Edge, Safari or Firefox over HTTPS to receive push
              notifications. In-app alerts still work in this browser.
            </p>
          )}
          {pushState === "unconfigured" && (
            <p className="install-hint">
              An administrator must set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY on
              the server before devices can subscribe.
            </p>
          )}
          {isSystemAdmin && (pushState === "on" || pushState === "off") && (
            <button
              type="button"
              className="secondary-btn"
              onClick={() => void sendTestPush()}
              disabled={pushBusy}
            >
              Send test notification
            </button>
          )}
        </div>
        {pushMessage && <div className="inline-message">{pushMessage}</div>}
      </section>
      <section className="panel narrow-panel">
        <div className="panel-head">
          <div>
            <h3>Install ShopDesk</h3>
            <p>Add ShopDesk to this device for a home screen icon and full-screen use.</p>
          </div>
          <Smartphone className="panel-symbol" />
        </div>
        {installed ? (
          <div className="install-state">
            <CheckCircle2 size={18} />
            <div>
              <b>Installed on this device</b>
              <small>Open ShopDesk from your home screen or app list.</small>
            </div>
          </div>
        ) : (
          <>
            <div className="install-state">
              <Download size={18} />
              <div>
                <b>ShopDesk app</b>
                <small>
                  Works offline for the app shell, opens without a browser bar
                  and keeps your session on this device.
                </small>
              </div>
            </div>
            {installAvailable ? (
              <button
                type="button"
                className="primary-btn install-action"
                onClick={onInstall}
              >
                <Download size={16} /> Install ShopDesk
              </button>
            ) : (
              <p className="install-hint">
                {isIOS
                  ? "On iPhone or iPad: open the Share menu in Safari, then choose Add to Home Screen."
                  : "Open ShopDesk in Chrome or Edge, then use the browser menu and choose Install app. Installation is available once the app loads."}
              </p>
            )}
          </>
        )}
      </section>
      <section className="panel narrow-panel">
        <div className="panel-head">
          <div>
            <h3>About ShopDesk</h3>
            <p>Family shop management, built for daily use.</p>
          </div>
        </div>
        <div className="about-row">
          <span>Version</span>
          <b>1.0.0</b>
        </div>
        <div className="about-row">
          <span>Developed by</span>
          <a href="https://zntech.tech" target="_blank" rel="noopener noreferrer">
            zntech.tech
          </a>
        </div>
        <div className="about-row">
          <span>Branding</span>
          <small>
            ShopDesk is proudly developed by{" "}
            <a
              href="https://zntech.tech"
              target="_blank"
              rel="noopener noreferrer"
            >
              zntech.tech
            </a>
            .
          </small>
        </div>
      </section>
    </>
  );
}
export default App;
