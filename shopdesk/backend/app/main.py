from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
import logging
import os
from pathlib import Path
import re
import threading
import time
from collections import defaultdict, deque
from zoneinfo import ZoneInfo
from uuid import uuid4
from typing import Optional
from urllib.parse import urlsplit

try:
    from dotenv import load_dotenv

    # Optional backend/.env so local PostgreSQL settings need no shell exports.
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
except ImportError:
    pass

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.security import OAuth2PasswordBearer
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from jose import jwt, JWTError
from passlib.context import CryptContext
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import create_engine, String, Integer, Numeric, DateTime, Date, ForeignKey, Boolean, cast, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker, Session

try:
    from pywebpush import WebPushException, webpush
    PUSH_LIB_AVAILABLE = True
except ImportError:  # Keeps the API bootable if the optional push wheel is missing.
    webpush = None
    WebPushException = Exception
    PUSH_LIB_AVAILABLE = False

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./shopdesk.db")
SECRET_KEY = os.getenv("SECRET_KEY", "CHANGE-ME-before-deployment-use-a-long-random-secret")
ENVIRONMENT = os.getenv("ENVIRONMENT", "development").lower()
IS_PRODUCTION = ENVIRONMENT in {"production", "staging"}
SHOP_TIMEZONE = ZoneInfo(os.getenv("SHOP_TIMEZONE", "Africa/Lusaka"))
ALGORITHM = "HS256"
JWT_ISSUER = "shopdesk"
ACCESS_TOKEN_MINUTES = max(15, min(int(os.getenv("ACCESS_TOKEN_MINUTES", "720")), 1440))
LOGIN_MAX_ATTEMPTS = max(3, int(os.getenv("LOGIN_MAX_ATTEMPTS", "5")))
LOGIN_WINDOW_SECONDS = max(60, int(os.getenv("LOGIN_WINDOW_SECONDS", "900")))
MAX_REQUEST_BYTES = max(1024, int(os.getenv("MAX_REQUEST_BYTES", str(1024 * 1024))))
# Web Push (VAPID): keys are generated once and supplied through the environment.
VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY", "").strip()
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY", "").strip()
VAPID_SUBJECT = os.getenv("VAPID_SUBJECT", "mailto:owner@zntech.tech").strip()
PUSH_ENABLED = PUSH_LIB_AVAILABLE and bool(VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY)
# OWASP A10: only real push services may be called. Endpoints outside this list are rejected,
# so a stolen session cannot point deliveries at an internal or attacker-controlled host.
PUSH_HOST_SUFFIXES = (
    "fcm.googleapis.com",
    "android.googleapis.com",
    "updates.push.services.mozilla.com",
    "web.push.apple.com",
    ".push.apple.com",
    ".notify.windows.com",
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("shopdesk")
connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
pwd = CryptContext(schemes=["argon2"], deprecated="auto")
oauth2 = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")

class Base(DeclarativeBase): pass
class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(160))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(30), default="cashier")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    token_version: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
class CashShift(Base):
    __tablename__ = "cash_shifts"
    id: Mapped[int] = mapped_column(primary_key=True)
    cashier_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    opened_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    opening_float: Mapped[Decimal] = mapped_column(Numeric(12,2), default=0)
    counted_cash: Mapped[Optional[Decimal]] = mapped_column(Numeric(12,2), nullable=True)
    expected_cash: Mapped[Optional[Decimal]] = mapped_column(Numeric(12,2), nullable=True)
    cash_variance: Mapped[Optional[Decimal]] = mapped_column(Numeric(12,2), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    approved_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    opened_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), index=True)
    sku: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    category: Mapped[str] = mapped_column(String(100), default="General")
    unit: Mapped[str] = mapped_column(String(30), default="each")
    cost_price: Mapped[Decimal] = mapped_column(Numeric(12,2), default=0)
    selling_price: Mapped[Decimal] = mapped_column(Numeric(12,2), default=0)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12,3), default=0)
    reorder_level: Mapped[Decimal] = mapped_column(Numeric(12,3), default=5)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
class Sale(Base):
    __tablename__ = "sales"
    id: Mapped[int] = mapped_column(primary_key=True)
    receipt_no: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    total: Mapped[Decimal] = mapped_column(Numeric(12,2))
    payment_method: Mapped[str] = mapped_column(String(30), default="Cash")
    amount_paid: Mapped[Decimal] = mapped_column(Numeric(12,2), default=0)
    balance_due: Mapped[Decimal] = mapped_column(Numeric(12,2), default=0)
    credit_status: Mapped[str] = mapped_column(String(20), default="paid", index=True)
    due_date: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True, index=True)
    customer_id: Mapped[Optional[int]] = mapped_column(ForeignKey("customers.id"), nullable=True, index=True)
    cashier_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
    shift_id: Mapped[Optional[int]] = mapped_column(ForeignKey("cash_shifts.id"), nullable=True)
    voided_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    voided_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(250), default="")
    items: Mapped[list["SaleItem"]] = relationship(cascade="all, delete-orphan")
class SaleItem(Base):
    __tablename__ = "sale_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    product_name: Mapped[str] = mapped_column(String(160))
    quantity: Mapped[Decimal] = mapped_column(Numeric(12,3))
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12,2))
    unit_cost: Mapped[Decimal] = mapped_column(Numeric(12,2))
    line_total: Mapped[Decimal] = mapped_column(Numeric(12,2))
class Expense(Base):
    __tablename__ = "expenses"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160))
    category: Mapped[str] = mapped_column(String(80), default="Other")
    amount: Mapped[Decimal] = mapped_column(Numeric(12,2))
    payment_method: Mapped[str] = mapped_column(String(30), default="Cash")
    shift_id: Mapped[Optional[int]] = mapped_column(ForeignKey("cash_shifts.id"), nullable=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
class Purchase(Base):
    __tablename__ = "purchases"
    id: Mapped[int] = mapped_column(primary_key=True)
    supplier_id: Mapped[Optional[int]] = mapped_column(ForeignKey("suppliers.id"), nullable=True, index=True)
    supplier: Mapped[str] = mapped_column(String(160), default="Walk-in supplier")
    reference: Mapped[str] = mapped_column(String(80), default="")
    total: Mapped[Decimal] = mapped_column(Numeric(12,2))
    amount_paid: Mapped[Decimal] = mapped_column(Numeric(12,2), default=0)
    balance_due: Mapped[Decimal] = mapped_column(Numeric(12,2), default=0)
    payment_status: Mapped[str] = mapped_column(String(20), default="paid", index=True)
    due_date: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
class StockMovement(Base):
    __tablename__ = "stock_movements"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    movement_type: Mapped[str] = mapped_column(String(30))
    quantity: Mapped[Decimal] = mapped_column(Numeric(12,3))
    note: Mapped[str] = mapped_column(String(250), default="")
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
class AppNotification(Base):
    __tablename__ = "app_notifications"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(160))
    body: Mapped[str] = mapped_column(String(500), default="")
    kind: Mapped[str] = mapped_column(String(40), default="general", index=True)
    page: Mapped[str] = mapped_column(String(40), default="Dashboard")
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
class PushSubscription(Base):
    __tablename__ = "push_subscriptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    endpoint: Mapped[str] = mapped_column(String(600), unique=True, index=True)
    p256dh: Mapped[str] = mapped_column(String(200))
    auth: Mapped[str] = mapped_column(String(100))
    user_agent: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    last_seen: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
class Customer(Base):
    __tablename__ = "customers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), index=True)
    phone: Mapped[str] = mapped_column(String(40), default="", index=True)
    email: Mapped[str] = mapped_column(String(160), default="")
    address: Mapped[str] = mapped_column(String(250), default="")
    credit_limit: Mapped[Decimal] = mapped_column(Numeric(12,2), default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
class CreditPayment(Base):
    __tablename__ = "credit_payments"
    id: Mapped[int] = mapped_column(primary_key=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("customers.id"), index=True)
    sale_id: Mapped[Optional[int]] = mapped_column(ForeignKey("sales.id"), nullable=True, index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12,2))
    payment_method: Mapped[str] = mapped_column(String(30), default="Cash")
    received_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    shift_id: Mapped[Optional[int]] = mapped_column(ForeignKey("cash_shifts.id"), nullable=True)
    note: Mapped[str] = mapped_column(String(250), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
class SaleReturn(Base):
    __tablename__ = "sale_returns"
    id: Mapped[int] = mapped_column(primary_key=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id"), index=True)
    returned_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    approved_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    total_refund: Mapped[Decimal] = mapped_column(Numeric(12,2))
    refund_method: Mapped[str] = mapped_column(String(30), default="Cash")
    reason: Mapped[str] = mapped_column(String(250), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
    items: Mapped[list["SaleReturnItem"]] = relationship(cascade="all, delete-orphan")
class SaleReturnItem(Base):
    __tablename__ = "sale_return_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    return_id: Mapped[int] = mapped_column(ForeignKey("sale_returns.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    quantity: Mapped[Decimal] = mapped_column(Numeric(12,3))
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12,2))
    line_total: Mapped[Decimal] = mapped_column(Numeric(12,2))
class Supplier(Base):
    __tablename__ = "suppliers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), index=True)
    phone: Mapped[str] = mapped_column(String(40), default="")
    email: Mapped[str] = mapped_column(String(160), default="")
    address: Mapped[str] = mapped_column(String(250), default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
class SupplierPayment(Base):
    __tablename__ = "supplier_payments"
    id: Mapped[int] = mapped_column(primary_key=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("suppliers.id"), index=True)
    purchase_id: Mapped[Optional[int]] = mapped_column(ForeignKey("purchases.id"), nullable=True, index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12,2))
    payment_method: Mapped[str] = mapped_column(String(30), default="Cash")
    paid_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str] = mapped_column(String(250), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(80), index=True)
    entity_type: Mapped[str] = mapped_column(String(50), index=True)
    entity_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    details: Mapped[str] = mapped_column(String(1000), default="")
    ip_address: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(160), index=True)
    attempted_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)

# The schema is owned by Alembic (backend/alembic/versions). Nothing is created at import
# or startup, so a deployment can never silently drift from its migrations.
# Apply it with `alembic upgrade head` (the container does this in backend/entrypoint.sh).

if IS_PRODUCTION and (SECRET_KEY.startswith("CHANGE-ME") or len(SECRET_KEY) < 32):
    raise RuntimeError("SECRET_KEY must be a random value of at least 32 characters outside development")

def get_db():
    db = SessionLocal()
    try: yield db
    finally: db.close()

def current_user(token: str = Depends(oauth2), db: Session = Depends(get_db)):
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM], issuer=JWT_ISSUER, options={"require_exp": True})
        uid = int(payload.get("sub", 0))
        tv = int(payload.get("tv", 0))
    except (JWTError, ValueError): raise HTTPException(status_code=401, detail="Invalid or expired session")
    user = db.get(User, uid)
    if not user or not user.active: raise HTTPException(status_code=401, detail="Account unavailable")
    if tv != (user.token_version or 0): raise HTTPException(status_code=401, detail="Session has been revoked")
    return user

def manager_user(user: User = Depends(current_user)):
    if user.role not in ("admin", "manager"): raise HTTPException(status_code=403, detail="Manager permission required")
    return user

def administrator(user: User = Depends(current_user)):
    # `admin` is the single highest role; there is intentionally no separate super-admin.
    if user.role != "admin": raise HTTPException(status_code=403, detail="Administrator permission required")
    return user

# OWASP A04/A07: in-memory login throttling. One shop runs a single API process,
# so a bounded per-process limiter is enough and adds no external dependency.
_login_attempts: dict[str, deque] = defaultdict(deque)
_login_lock = threading.Lock()
COMMON_PASSWORDS = {"password", "password1", "password123", "12345678", "123456789", "qwerty123", "admin123", "shopdesk123"}

def _client_ip(request: Request) -> str:
    # Only trust proxy headers when the deployment states it is behind a trusted proxy.
    if os.getenv("TRUST_PROXY_HEADERS", "false").lower() == "true":
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            return forwarded.split(",")[0].strip()[:64]
    return request.client.host if request.client else "unknown"

def _login_key(request: Request, username: str) -> str:
    return f"{_client_ip(request)}:{username.strip().lower()[:80]}"

def _prune_attempts(attempts: deque) -> None:
    cutoff = time.monotonic() - LOGIN_WINDOW_SECONDS
    while attempts and attempts[0] < cutoff:
        attempts.popleft()

def _login_blocked(db: Session, key: str) -> bool:
    cutoff = datetime.utcnow() - timedelta(seconds=LOGIN_WINDOW_SECONDS)
    db.query(LoginAttempt).filter(LoginAttempt.attempted_at < cutoff).delete(synchronize_session=False)
    db.commit()
    count = db.query(func.count(LoginAttempt.id)).filter(LoginAttempt.key == key, LoginAttempt.attempted_at >= cutoff).scalar()
    return (count or 0) >= LOGIN_MAX_ATTEMPTS

def _record_failed_login(db: Session, key: str) -> None:
    db.add(LoginAttempt(key=key, attempted_at=datetime.utcnow()))
    db.commit()

def _clear_login_attempts(db: Session, key: str) -> None:
    db.query(LoginAttempt).filter(LoginAttempt.key == key).delete(synchronize_session=False)
    db.commit()

def log_audit(db: Session, user_id: Optional[int], action: str, entity_type: str, entity_id: Optional[int] = None, details: str = "", ip_address: str = "") -> None:
    db.add(AuditLog(user_id=user_id, action=action[:80], entity_type=entity_type[:50], entity_id=entity_id, details=details[:1000], ip_address=ip_address[:64]))

def password_is_strong(value: str) -> bool:
    return (
        len(value) >= 10
        and re.search(r"[A-Za-z]", value) is not None
        and re.search(r"\d", value) is not None
        and value.lower() not in COMMON_PASSWORDS
    )

class LoginIn(BaseModel): username: str = Field(min_length=1, max_length=80); password: str = Field(min_length=1, max_length=256)
class PasswordChangeIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=10, max_length=256)
class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=160); sku: str = Field(min_length=1, max_length=80)
    category: str = Field(default="General", max_length=100); unit: str = Field(default="each", max_length=30)
    cost_price: Decimal = Field(default=0, ge=0); selling_price: Decimal = Field(default=0, ge=0)
    quantity: Decimal = Field(default=0, ge=0); reorder_level: Decimal = Field(default=5, ge=0)
class ProductOut(ProductIn):
    id: int; active: bool
    model_config = ConfigDict(from_attributes=True)
class SaleLineIn(BaseModel): product_id: int; quantity: Decimal = Field(gt=0)
class SaleIn(BaseModel):
    items: list[SaleLineIn] = Field(min_length=1)
    payment_method: str = Field(default="Cash", pattern="^(Cash|Card|Mobile Money|Bank Transfer|Credit)$")
    customer_id: Optional[int] = None
    amount_paid: Optional[Decimal] = Field(default=None, ge=0)
    due_date: Optional[datetime] = None
class ExpenseIn(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    category: str = Field(default="Other", max_length=80)
    amount: Decimal = Field(gt=0)
    payment_method: str = Field(default="Cash", pattern="^(Cash|Card|Mobile Money|Bank Transfer)$")
    note: str = Field(default="", max_length=500)
class PurchaseLineIn(BaseModel): product_id: int; quantity: Decimal = Field(gt=0); unit_cost: Decimal = Field(ge=0)
class PurchaseIn(BaseModel):
    supplier_id: Optional[int] = None
    supplier: str = Field(default="Walk-in supplier", max_length=160)
    reference: str = Field(default="", max_length=80)
    note: str = Field(default="", max_length=500)
    amount_paid: Optional[Decimal] = Field(default=None, ge=0)
    due_date: Optional[datetime] = None
    items: list[PurchaseLineIn] = Field(min_length=1)
class UserIn(BaseModel):
    username: str = Field(min_length=3, max_length=80)
    full_name: str = Field(min_length=1, max_length=160)
    password: str = Field(min_length=8, max_length=256)
    role: str = Field(default="cashier", pattern="^(cashier|manager|admin)$")
class UserUpdateIn(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=160)
    role: Optional[str] = Field(default=None, pattern="^(cashier|manager|admin)$")
    active: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=10, max_length=256)
class CustomerIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    phone: str = Field(default="", max_length=40)
    email: str = Field(default="", max_length=160)
    address: str = Field(default="", max_length=250)
    credit_limit: Decimal = Field(default=0, ge=0)
    note: str = Field(default="", max_length=500)
class CreditPaymentIn(BaseModel):
    sale_id: Optional[int] = None
    amount: Decimal = Field(gt=0)
    payment_method: str = Field(default="Cash", pattern="^(Cash|Card|Mobile Money|Bank Transfer)$")
    note: str = Field(default="", max_length=250)
class SaleReturnLineIn(BaseModel):
    product_id: int
    quantity: Decimal = Field(gt=0)
class SaleReturnIn(BaseModel):
    items: list[SaleReturnLineIn] = Field(min_length=1)
    refund_method: str = Field(default="Credit Clear", pattern="^(Cash|Credit Clear|Mobile Money|Card|Bank Transfer)$")
    reason: str = Field(default="", max_length=250)
class SaleVoidIn(BaseModel):
    reason: str = Field(min_length=3, max_length=250)
class SupplierIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    phone: str = Field(default="", max_length=40)
    email: str = Field(default="", max_length=160)
    address: str = Field(default="", max_length=250)
    note: str = Field(default="", max_length=500)
class SupplierPaymentIn(BaseModel):
    purchase_id: Optional[int] = None
    amount: Decimal = Field(gt=0)
    payment_method: str = Field(default="Cash", pattern="^(Cash|Card|Mobile Money|Bank Transfer)$")
    note: str = Field(default="", max_length=250)
class OpenCashShiftIn(BaseModel):
    opening_float: Decimal = Field(ge=0)
    note: str = Field(default="", max_length=500)
class CloseCashShiftIn(BaseModel):
    counted_cash: Decimal = Field(ge=0)
    note: str = Field(default="", max_length=500)
class ApproveCashShiftIn(BaseModel):
    note: str = Field(default="", max_length=500)
class PushKeysIn(BaseModel):
    p256dh: str = Field(min_length=20, max_length=200)
    auth: str = Field(min_length=8, max_length=100)
class PushSubscribeIn(BaseModel):
    endpoint: str = Field(min_length=12, max_length=600)
    keys: PushKeysIn
class PushEndpointIn(BaseModel):
    endpoint: str = Field(min_length=12, max_length=600)
class NotificationReadIn(BaseModel):
    ids: Optional[list[int]] = None

app = FastAPI(
    title="ShopDesk API",
    version="1.0.0",
    description="Family shop management API",
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
)
origins = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if origin.strip()]
if IS_PRODUCTION and "*" in origins:
    raise RuntimeError("CORS_ORIGINS must list explicit origins outside development")
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)

allowed_hosts = [host.strip() for host in os.getenv("ALLOWED_HOSTS", "").split(",") if host.strip()]
if allowed_hosts:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)

@app.middleware("http")
async def security_headers(request: Request, call_next):
    """OWASP A02/A05/A08: transport, browser and caching hardening on every response."""
    if request.url.path.startswith("/api/") and request.headers.get("transfer-encoding", "").lower() == "chunked":
        # A chunked body has no Content-Length, so the size cap below cannot apply.
        return JSONResponse({"detail": "Content-Length required"}, status_code=411)
    declared_length = request.headers.get("content-length")
    if declared_length:
        try:
            if int(declared_length) > MAX_REQUEST_BYTES:
                return JSONResponse({"detail": "Request body too large"}, status_code=413)
        except ValueError:
            return JSONResponse({"detail": "Invalid Content-Length header"}, status_code=400)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; "
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"
    )
    if IS_PRODUCTION or request.url.scheme == "https":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    if response.headers.get("server"):
        del response.headers["server"]
    return response

@app.get("/health")
def health(): return {"status":"ok", "service":"shopdesk-api", "time":datetime.now(timezone.utc).isoformat()}
@app.get("/ready")
def readiness(db:Session=Depends(get_db)):
    db.execute(__import__("sqlalchemy").text("SELECT 1"))
    return {"status":"ready","database":"connected"}
@app.post("/api/v1/auth/login")
def login(data: LoginIn, request: Request, db: Session = Depends(get_db)):
    key = _login_key(request, data.username)
    ip = _client_ip(request)
    if _login_blocked(db, key):
        logger.warning("login blocked by rate limit ip=%s username=%s", ip, data.username[:80])
        raise HTTPException(status_code=429, detail="Too many sign-in attempts. Try again later.", headers={"Retry-After": str(LOGIN_WINDOW_SECONDS)})
    user = db.query(User).filter(User.username == data.username).first()
    if not user or not user.active or not pwd.verify(data.password, user.password_hash):
        _record_failed_login(db, key)
        logger.warning("failed login ip=%s username=%s", ip, data.username[:80])
        raise HTTPException(status_code=401, detail="Incorrect username or password")
    _clear_login_attempts(db, key)
    issued_at = datetime.now(timezone.utc)
    token = jwt.encode({"sub":str(user.id), "tv":user.token_version or 0, "iss":JWT_ISSUER, "iat":issued_at, "exp":issued_at+timedelta(minutes=ACCESS_TOKEN_MINUTES)}, SECRET_KEY, algorithm=ALGORITHM)
    return {"access_token":token, "token_type":"bearer", "user":{"id":user.id,"username":user.username,"full_name":user.full_name,"role":user.role}}
@app.get("/api/v1/auth/me")
def me(user: User = Depends(current_user)): return {"id":user.id,"username":user.username,"full_name":user.full_name,"role":user.role}
@app.post("/api/v1/auth/change-password")
def change_password(data: PasswordChangeIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not pwd.verify(data.current_password, user.password_hash):
        logger.warning("password change rejected user=%s", user.username)
        raise HTTPException(status_code=401, detail="Current password is incorrect")
    if data.current_password == data.new_password:
        raise HTTPException(status_code=400, detail="Choose a password you have not used here before")
    if not password_is_strong(data.new_password):
        raise HTTPException(status_code=400, detail="Password must be at least 10 characters and include a letter and a number")
    user.password_hash = pwd.hash(data.new_password)
    user.token_version = (user.token_version or 0) + 1
    log_audit(db, user.id, "password_change", "user", user.id, f"Password changed for {user.username}", _client_ip(request))
    db.commit()
    logger.info("password changed user=%s", user.username)
    return {"message": "Password updated. Please sign in again."}

@app.get("/api/v1/products", response_model=list[ProductOut])
def products(q: Optional[str]=Query(default=None, max_length=80), limit:int=Query(default=200, ge=1, le=1000), offset:int=Query(default=0, ge=0), db: Session=Depends(get_db), user: User=Depends(current_user)):
    query=db.query(Product).filter(Product.active.is_(True))
    if q:
        # OWASP A03: escape SQL LIKE wildcards so user input cannot broaden the query.
        term = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        query=query.filter(Product.name.ilike(f"%{term}%", escape="\\") | Product.sku.ilike(f"%{term}%", escape="\\"))
    return query.order_by(Product.name).offset(offset).limit(limit).all()
@app.post("/api/v1/products", response_model=ProductOut)
def create_product(data: ProductIn, db: Session=Depends(get_db), user: User=Depends(manager_user)):
    if db.query(Product).filter(Product.sku==data.sku).first(): raise HTTPException(409,"SKU already exists")
    p=Product(**data.model_dump()); db.add(p); db.flush()
    if p.quantity: db.add(StockMovement(product_id=p.id,movement_type="opening",quantity=p.quantity,note="Opening stock",user_id=user.id))
    db.commit(); db.refresh(p); return p
@app.patch("/api/v1/products/{pid}", response_model=ProductOut)
def update_product(pid:int, data:ProductIn, request:Request, db:Session=Depends(get_db), user:User=Depends(manager_user)):
    p=db.get(Product,pid)
    if not p: raise HTTPException(404,"Product not found")
    if data.sku != p.sku and db.query(Product).filter(Product.sku==data.sku).first(): raise HTTPException(409,"SKU already exists")
    old_cost, old_sell = p.cost_price, p.selling_price
    for k,v in data.model_dump().items():
        if k != "quantity": setattr(p,k,v)
    if old_cost != p.cost_price or old_sell != p.selling_price:
        log_audit(db, user.id, "product_price_update", "product", p.id, f"{p.name}: cost {old_cost}->{p.cost_price}, sell {old_sell}->{p.selling_price}", _client_ip(request))
    db.commit(); db.refresh(p); return p
@app.post("/api/v1/products/{pid}/adjust")
def adjust_stock(pid:int, background:BackgroundTasks, request:Request, quantity:Decimal=Query(...), note:str=Query(default="Manual adjustment", max_length=250), db:Session=Depends(get_db), user:User=Depends(manager_user)):
    p=db.get(Product,pid)
    if not p: raise HTTPException(404,"Product not found")
    if p.quantity+quantity < 0: raise HTTPException(400,"Adjustment would make stock negative")
    p.quantity += quantity; db.add(StockMovement(product_id=pid,movement_type="adjustment",quantity=quantity,note=note,user_id=user.id))
    log_audit(db, user.id, "stock_adjustment", "product", p.id, f"{p.name}: qty {quantity:+} ({note})", _client_ip(request))
    db.commit()
    if quantity < 0 and p.quantity <= p.reorder_level:
        notify_roles(db, ("admin","manager"), "Stock running low", f"{p.name} now has {p.quantity} left (reorder at {p.reorder_level}).", "low_stock", "Inventory", background)
    return {"message":"Stock adjusted","quantity":p.quantity}

@app.post("/api/v1/sales")
def create_sale(data:SaleIn, background:BackgroundTasks, db:Session=Depends(get_db), user:User=Depends(current_user)):
    try:
        total=Decimal("0.00"); prepared=[]
        open_shift=db.query(CashShift).filter(CashShift.cashier_id==user.id,CashShift.status=="open").first()
        if data.payment_method=="Cash" and not open_shift:
            raise HTTPException(409,"Open a cash shift before recording cash sales")
        # Consolidate duplicate product lines before validating stock to prevent overselling.
        quantities={}
        for line in data.items:
            quantities[line.product_id]=quantities.get(line.product_id,Decimal("0"))+line.quantity
        for product_id, quantity in quantities.items():
            p=db.query(Product).filter(Product.id==product_id,Product.active.is_(True)).with_for_update().first()
            if not p: raise HTTPException(404,f"Product {product_id} not found")
            if p.quantity < quantity: raise HTTPException(409,f"Insufficient stock for {p.name}; available {p.quantity}")
            amount=(p.selling_price*quantity).quantize(Decimal("0.01")); total+=amount; prepared.append((p,quantity,amount))

        if data.payment_method == "Credit":
            if not data.customer_id:
                raise HTTPException(400, "Select a customer for credit sales")
            cust = db.get(Customer, data.customer_id)
            if not cust or not cust.active:
                raise HTTPException(404, "Customer not found or inactive")
            paid = (data.amount_paid if data.amount_paid is not None else Decimal("0.00")).quantize(Decimal("0.01"))
            if paid > total:
                raise HTTPException(400, "Amount paid cannot exceed sale total")
            balance = (total - paid).quantize(Decimal("0.01"))
            if cust.credit_limit > 0:
                current_bal = db.query(func.coalesce(func.sum(Sale.balance_due), 0)).filter(
                    Sale.customer_id == cust.id, Sale.voided_at.is_(None), Sale.balance_due > 0
                ).scalar()
                if Decimal(str(current_bal)) + balance > cust.credit_limit:
                    raise HTTPException(409, f"Credit limit exceeded for {cust.name} (limit {cust.credit_limit})")
            c_status = "paid" if balance == 0 else ("partial" if paid > 0 else "unpaid")
        else:
            paid = total
            balance = Decimal("0.00")
            c_status = "paid"

        sale=Sale(
            receipt_no=f"SD-{datetime.now(timezone.utc):%y%m%d%H%M%S%f}-{uuid4().hex[:6].upper()}",
            total=total,payment_method=data.payment_method,amount_paid=paid,balance_due=balance,
            credit_status=c_status,due_date=data.due_date,customer_id=data.customer_id,
            cashier_id=user.id,shift_id=open_shift.id if open_shift else None
        )
        db.add(sale); db.flush()
        for p,qty,amount in prepared:
            p.quantity-=qty
            db.add(SaleItem(sale_id=sale.id,product_id=p.id,product_name=p.name,quantity=qty,unit_price=p.selling_price,unit_cost=p.cost_price,line_total=amount))
            db.add(StockMovement(product_id=p.id,movement_type="sale",quantity=-qty,note=sale.receipt_no,user_id=user.id))
        db.commit()
        low=[p for p,_,_ in prepared if p.quantity <= p.reorder_level]
        if low:
            summary=", ".join(f"{p.name} ({p.quantity} left)" for p in low[:3])
            if len(low) > 3: summary += f" and {len(low)-3} more"
            notify_roles(db, ("admin","manager"), "Low stock after sale", summary, "low_stock", "Inventory", background)
        return {"id":sale.id,"receipt_no":sale.receipt_no,"total":total,"amount_paid":paid,"balance_due":balance,"credit_status":c_status,"payment_method":sale.payment_method,"created_at":sale.created_at}
    except Exception:
        db.rollback(); raise
@app.get("/api/v1/sales")
def sales(limit:int=Query(default=50, ge=1, le=200), db:Session=Depends(get_db), user:User=Depends(current_user)):
    query=db.query(Sale)
    if user.role == "cashier":
        # OWASP A01: cashiers only see the transactions they recorded.
        query=query.filter(Sale.cashier_id==user.id)
    rows=query.order_by(Sale.created_at.desc()).limit(limit).all()
    return [{"id":s.id,"receipt_no":s.receipt_no,"total":s.total,"amount_paid":s.amount_paid,"balance_due":s.balance_due,"credit_status":s.credit_status,"customer_id":s.customer_id,"due_date":s.due_date,"voided_at":s.voided_at,"payment_method":s.payment_method,"created_at":s.created_at,"items":[{"product_id":i.product_id,"name":i.product_name,"quantity":i.quantity,"unit_price":i.unit_price,"line_total":i.line_total} for i in s.items]} for s in rows]
@app.post("/api/v1/expenses")
def add_expense(data:ExpenseIn,db:Session=Depends(get_db),user:User=Depends(current_user)):
    open_shift=db.query(CashShift).filter(CashShift.cashier_id==user.id,CashShift.status=="open").first()
    e=Expense(**data.model_dump(),shift_id=open_shift.id if (open_shift and data.payment_method=="Cash") else None,user_id=user.id)
    db.add(e); db.commit(); db.refresh(e)
    return {"id":e.id,"title":e.title,"category":e.category,"amount":e.amount,"payment_method":e.payment_method,"created_at":e.created_at}
@app.get("/api/v1/expenses")
def expenses(db:Session=Depends(get_db),user:User=Depends(current_user)):
    query=db.query(Expense)
    if user.role == "cashier":
        query=query.filter(Expense.user_id==user.id)
    return [{"id":e.id,"title":e.title,"category":e.category,"amount":e.amount,"created_at":e.created_at} for e in query.order_by(Expense.created_at.desc()).limit(100).all()]
@app.post("/api/v1/purchases")
def add_purchase(data:PurchaseIn,db:Session=Depends(get_db),user:User=Depends(manager_user)):
    try:
        total=Decimal("0.00"); prepared=[]
        for line in data.items:
            p=db.query(Product).filter(Product.id==line.product_id).with_for_update().first()
            if not p: raise HTTPException(404,f"Product {line.product_id} not found")
            total += line.quantity*line.unit_cost; prepared.append((p,line))
        pur=Purchase(supplier=data.supplier,reference=data.reference,note=data.note,total=total,user_id=user.id); db.add(pur)
        for p,line in prepared:
            previous_value = p.quantity * p.cost_price
            received_value = line.quantity * line.unit_cost
            p.quantity += line.quantity
            p.cost_price = (previous_value + received_value) / p.quantity if p.quantity else line.unit_cost
            db.add(StockMovement(product_id=p.id,movement_type="purchase",quantity=line.quantity,note=f"Purchase {data.reference}",user_id=user.id))
        db.commit(); return {"id":pur.id,"total":total,"message":"Purchase recorded and stock updated"}
    except Exception: db.rollback(); raise
@app.get("/api/v1/reports/summary")
def summary(db:Session=Depends(get_db),user:User=Depends(current_user)):
    start=datetime.now(SHOP_TIMEZONE).replace(hour=0,minute=0,second=0,microsecond=0).astimezone(timezone.utc).replace(tzinfo=None)
    today_sales=db.query(func.coalesce(func.sum(Sale.total),0)).filter(Sale.created_at>=start).scalar()
    today_cost=db.query(func.coalesce(func.sum(SaleItem.unit_cost*SaleItem.quantity),0)).join(Sale).filter(Sale.created_at>=start).scalar()
    today_exp=db.query(func.coalesce(func.sum(Expense.amount),0)).filter(Expense.created_at>=start).scalar()
    count=db.query(func.count(Sale.id)).filter(Sale.created_at>=start).scalar()
    stock_value=db.query(func.coalesce(func.sum(Product.quantity*Product.cost_price),0)).filter(Product.active.is_(True)).scalar()
    low=db.query(func.count(Product.id)).filter(Product.active.is_(True),Product.quantity<=Product.reorder_level).scalar()
    return {"today_sales":today_sales,"today_profit":today_sales-today_cost-today_exp,"today_expenses":today_exp,"transactions":count,"stock_value":stock_value,"low_stock":low,"products":db.query(func.count(Product.id)).filter(Product.active.is_(True)).scalar()}
@app.get("/api/v1/reports/daily")
def daily_report(days:int=Query(default=7, ge=1, le=90),db:Session=Depends(get_db),user:User=Depends(current_user)):
    since=datetime.now(timezone.utc).replace(tzinfo=None)-timedelta(days=days)
    # SQLite keeps dates as text (func.date); PostgreSQL needs a CAST to date.
    day = func.date(Sale.created_at) if db.get_bind().dialect.name == "sqlite" else cast(Sale.created_at, Date)
    rows=db.query(day,func.sum(Sale.total),func.count(Sale.id)).filter(Sale.created_at>=since).group_by(day).order_by(day).all()
    return [{"date":str(r[0]),"sales":r[1],"transactions":r[2]} for r in rows]
@app.get("/api/v1/reports/reorder")
def reorder_report(db:Session=Depends(get_db),user:User=Depends(current_user)):
    items=[]
    total=Decimal("0")
    for p in db.query(Product).filter(Product.active.is_(True),Product.quantity<=Product.reorder_level).order_by(Product.name).all():
        target=max(p.reorder_level*Decimal("2"),p.reorder_level+Decimal("1"))
        quantity=max(target-p.quantity,Decimal("0"))
        estimated_cost=quantity*p.cost_price
        total += estimated_cost
        items.append({
            "product_id":p.id,
            "name":p.name,
            "sku":p.sku,
            "available":p.quantity,
            "reorder_level":p.reorder_level,
            "recommended_quantity":quantity,
            "unit_cost":p.cost_price,
            "estimated_cost":estimated_cost,
        })
    return {"items":items,"item_count":len(items),"estimated_total":total}
@app.get("/api/v1/reports/cashier-today")
def cashier_today(db:Session=Depends(get_db),user:User=Depends(current_user)):
    start=datetime.now(SHOP_TIMEZONE).replace(hour=0,minute=0,second=0,microsecond=0).astimezone(timezone.utc).replace(tzinfo=None)
    sales=db.query(Sale).filter(Sale.created_at>=start)
    if user.role=="cashier":
        sales=sales.filter(Sale.cashier_id==user.id)
    rows=sales.order_by(Sale.created_at.desc()).all()
    by_method={}
    for sale in rows:
        by_method[sale.payment_method]=by_method.get(sale.payment_method,Decimal("0"))+sale.total
    return {
        "cashier":{"id":user.id,"name":user.full_name,"role":user.role},
        "transactions":len(rows),
        "sales_total":sum((sale.total for sale in rows),Decimal("0")),
        "by_payment_method":[{"method":method,"amount":amount} for method,amount in by_method.items()],
        "sales":[{"receipt_no":sale.receipt_no,"total":sale.total,"payment_method":sale.payment_method,"created_at":sale.created_at} for sale in rows],
    }
@app.get("/api/v1/cash-shifts/current")
def current_cash_shift(db:Session=Depends(get_db),user:User=Depends(current_user)):
    shift=db.query(CashShift).filter(CashShift.cashier_id==user.id,CashShift.status=="open").order_by(CashShift.opened_at.desc()).first()
    if not shift: return None
    return {
        "id":shift.id,"opening_float":shift.opening_float,"status":shift.status,
        "opened_at":shift.opened_at,"note":shift.note,
    }
@app.post("/api/v1/cash-shifts/open")
def open_cash_shift(data:OpenCashShiftIn,db:Session=Depends(get_db),user:User=Depends(current_user)):
    existing=db.query(CashShift).filter(CashShift.cashier_id==user.id,CashShift.status=="open").first()
    if existing: raise HTTPException(409,"A cash shift is already open")
    shift=CashShift(cashier_id=user.id,opened_by=user.id,opening_float=data.opening_float,note=data.note)
    db.add(shift); db.commit(); db.refresh(shift)
    return {"id":shift.id,"opening_float":shift.opening_float,"opened_at":shift.opened_at,"status":shift.status}
@app.post("/api/v1/cash-shifts/{shift_id}/close")
def close_cash_shift(shift_id:int,data:CloseCashShiftIn,background:BackgroundTasks,db:Session=Depends(get_db),user:User=Depends(current_user)):
    shift=db.get(CashShift,shift_id)
    if not shift: raise HTTPException(404,"Cash shift not found")
    if shift.cashier_id!=user.id and user.role not in ("admin","manager"): raise HTTPException(403,"You cannot close another cashier's shift")
    if shift.status!="open": raise HTTPException(409,"Cash shift is already closed")
    cash_sales=db.query(func.coalesce(func.sum(Sale.total),0)).filter(Sale.shift_id==shift.id,Sale.payment_method=="Cash",Sale.voided_at.is_(None)).scalar()
    cash_credit_payments=db.query(func.coalesce(func.sum(CreditPayment.amount),0)).filter(CreditPayment.shift_id==shift.id,CreditPayment.payment_method=="Cash").scalar()
    cash_expenses=db.query(func.coalesce(func.sum(Expense.amount),0)).filter(Expense.shift_id==shift.id,Expense.payment_method=="Cash").scalar()
    expected=shift.opening_float+Decimal(str(cash_sales))+Decimal(str(cash_credit_payments))-Decimal(str(cash_expenses))
    variance=data.counted_cash-expected
    shift.counted_cash=data.counted_cash
    shift.expected_cash=expected
    shift.cash_variance=variance
    shift.status="closed"
    shift.note=(shift.note+" "+data.note).strip()
    shift.closed_at=datetime.utcnow()
    db.commit(); db.refresh(shift)
    if variance != 0:
        notify_roles(db, ("admin","manager"), "Cash variance on a closed shift",
                     f"{user.full_name} closed a shift with a variance of {variance}.", "cash_variance", "Reports", background)
    return {"id":shift.id,"opening_float":shift.opening_float,"cash_sales":cash_sales,"expected_cash":expected,
            "counted_cash":shift.counted_cash,"cash_variance":variance,"status":shift.status,"closed_at":shift.closed_at}
@app.post("/api/v1/cash-shifts/{shift_id}/approve")
def approve_cash_shift(shift_id:int,data:ApproveCashShiftIn,db:Session=Depends(get_db),user:User=Depends(manager_user)):
    shift=db.get(CashShift,shift_id)
    if not shift: raise HTTPException(404,"Cash shift not found")
    if shift.status!="closed": raise HTTPException(409,"The shift must be closed before approval")
    if shift.approved_by: raise HTTPException(409,"The shift is already approved")
    shift.approved_by=user.id
    shift.approved_at=datetime.utcnow()
    shift.note=(shift.note+" "+data.note).strip()
    db.commit(); db.refresh(shift)
    return {"id":shift.id,"status":shift.status,"approved_by":shift.approved_by,"approved_at":shift.approved_at}
@app.get("/api/v1/users")
def list_users(db:Session=Depends(get_db),user:User=Depends(administrator)):
    return [{"id":u.id,"username":u.username,"full_name":u.full_name,"role":u.role,"active":u.active} for u in db.query(User).order_by(User.full_name).all()]
@app.post("/api/v1/users")
def create_user(data:UserIn,db:Session=Depends(get_db),user:User=Depends(administrator)):
    if db.query(User).filter(User.username==data.username).first(): raise HTTPException(409,"Username already exists")
    if not password_is_strong(data.password):
        raise HTTPException(400,"Password must be at least 10 characters and include a letter and a number")
    u=User(username=data.username,full_name=data.full_name,role=data.role,password_hash=pwd.hash(data.password)); db.add(u); db.commit()
    logger.info("user created by=%s username=%s role=%s", user.username, u.username, u.role)
    return {"id":u.id,"username":u.username,"role":u.role}

@app.patch("/api/v1/users/{uid}")
def update_user(uid:int, data:UserUpdateIn, request:Request, db:Session=Depends(get_db), user:User=Depends(administrator)):
    u=db.get(User,uid)
    if not u: raise HTTPException(404,"User not found")
    changes=[]
    if data.full_name is not None:
        u.full_name=data.full_name; changes.append("full_name")
    if data.role is not None:
        u.role=data.role; changes.append(f"role={data.role}")
    if data.active is not None:
        if u.id == user.id and not data.active:
            raise HTTPException(400,"You cannot deactivate your own account")
        u.active=data.active
        if not data.active:
            u.token_version=(u.token_version or 0)+1
        changes.append(f"active={data.active}")
    if data.password is not None:
        if not password_is_strong(data.password):
            raise HTTPException(400,"Password must be at least 10 characters and include a letter and a number")
        u.password_hash=pwd.hash(data.password)
        u.token_version=(u.token_version or 0)+1
        changes.append("password_reset")
    log_audit(db, user.id, "user_update", "user", u.id, f"{u.username}: {', '.join(changes)}", _client_ip(request))
    db.commit(); db.refresh(u)
    return {"id":u.id,"username":u.username,"full_name":u.full_name,"role":u.role,"active":u.active}

# ---------------------------------------------------------------------------
# Customers & Credit Ledger
# ---------------------------------------------------------------------------
@app.get("/api/v1/customers")
def list_customers(q:Optional[str]=Query(default=None,max_length=80), db:Session=Depends(get_db), user:User=Depends(current_user)):
    query=db.query(Customer).filter(Customer.active.is_(True))
    if q:
        term=q.replace("\\","\\\\").replace("%","\\%").replace("_","\\_")
        query=query.filter(Customer.name.ilike(f"%{term}%",escape="\\") | Customer.phone.ilike(f"%{term}%",escape="\\"))
    rows=query.order_by(Customer.name).all()
    out=[]
    for c in rows:
        bal=db.query(func.coalesce(func.sum(Sale.balance_due),0)).filter(Sale.customer_id==c.id,Sale.voided_at.is_(None),Sale.balance_due>0).scalar()
        out.append({"id":c.id,"name":c.name,"phone":c.phone,"email":c.email,"address":c.address,"credit_limit":c.credit_limit,"outstanding_balance":Decimal(str(bal)),"note":c.note})
    return out

@app.post("/api/v1/customers")
def create_customer(data:CustomerIn, request:Request, db:Session=Depends(get_db), user:User=Depends(current_user)):
    c=Customer(**data.model_dump())
    db.add(c); db.flush()
    log_audit(db, user.id, "customer_create", "customer", c.id, f"Created customer {c.name}", _client_ip(request))
    db.commit(); db.refresh(c)
    return {"id":c.id,"name":c.name,"phone":c.phone,"credit_limit":c.credit_limit,"outstanding_balance":Decimal("0.00")}

@app.get("/api/v1/customers/{cid}/ledger")
def customer_ledger(cid:int, db:Session=Depends(get_db), user:User=Depends(current_user)):
    c=db.get(Customer,cid)
    if not c: raise HTTPException(404,"Customer not found")
    sales_rows=db.query(Sale).filter(Sale.customer_id==cid,Sale.voided_at.is_(None)).order_by(Sale.created_at.desc()).limit(100).all()
    payments_rows=db.query(CreditPayment).filter(CreditPayment.customer_id==cid).order_by(CreditPayment.created_at.desc()).limit(100).all()
    bal=sum((s.balance_due for s in sales_rows if s.balance_due>0), Decimal("0.00"))
    return {
        "customer":{"id":c.id,"name":c.name,"phone":c.phone,"credit_limit":c.credit_limit,"outstanding_balance":bal},
        "sales":[{"id":s.id,"receipt_no":s.receipt_no,"total":s.total,"amount_paid":s.amount_paid,"balance_due":s.balance_due,"credit_status":s.credit_status,"due_date":s.due_date,"created_at":s.created_at} for s in sales_rows],
        "payments":[{"id":p.id,"sale_id":p.sale_id,"amount":p.amount,"payment_method":p.payment_method,"note":p.note,"created_at":p.created_at} for p in payments_rows],
    }

@app.post("/api/v1/customers/{cid}/payments")
def record_credit_payment(cid:int, data:CreditPaymentIn, request:Request, db:Session=Depends(get_db), user:User=Depends(current_user)):
    c=db.get(Customer,cid)
    if not c or not c.active: raise HTTPException(404,"Customer not found")
    open_shift=db.query(CashShift).filter(CashShift.cashier_id==user.id,CashShift.status=="open").first()
    if data.payment_method=="Cash" and not open_shift:
        raise HTTPException(409,"Open a cash shift before receiving cash credit payments")
    remaining=data.amount.quantize(Decimal("0.01"))
    if data.sale_id:
        target_sales=db.query(Sale).filter(Sale.id==data.sale_id,Sale.customer_id==cid,Sale.voided_at.is_(None),Sale.balance_due>0).with_for_update().all()
        if not target_sales: raise HTTPException(404,"Open credit sale not found for this customer")
    else:
        target_sales=db.query(Sale).filter(Sale.customer_id==cid,Sale.voided_at.is_(None),Sale.balance_due>0).order_by(Sale.created_at.asc()).with_for_update().all()
    if not target_sales:
        raise HTTPException(400,"Customer has no outstanding credit balance")
    total_due=sum((s.balance_due for s in target_sales), Decimal("0.00"))
    if remaining > total_due:
        raise HTTPException(400, f"Payment ({remaining}) exceeds outstanding balance ({total_due})")
    applied=Decimal("0.00")
    for s in target_sales:
        if remaining <= 0: break
        pay=min(remaining, s.balance_due)
        s.amount_paid += pay
        s.balance_due -= pay
        s.credit_status = "paid" if s.balance_due == 0 else "partial"
        remaining -= pay
        applied += pay
    cp=CreditPayment(customer_id=cid,sale_id=data.sale_id,amount=applied,payment_method=data.payment_method,received_by=user.id,shift_id=open_shift.id if (open_shift and data.payment_method=="Cash") else None,note=data.note)
    db.add(cp)
    log_audit(db, user.id, "credit_payment", "customer", cid, f"Received {applied} via {data.payment_method}", _client_ip(request))
    db.commit()
    return {"message":"Credit payment recorded","amount_applied":applied,"new_balance":total_due-applied}

@app.get("/api/v1/reports/credit-aging")
def credit_aging(db:Session=Depends(get_db), user:User=Depends(current_user)):
    now=datetime.utcnow()
    open_sales=db.query(Sale).filter(Sale.voided_at.is_(None),Sale.balance_due>0).all()
    buckets={"current":Decimal("0"),"1_7_days":Decimal("0"),"8_30_days":Decimal("0"),"over_30_days":Decimal("0")}
    by_customer={}
    for s in open_sales:
        ref=s.due_date or s.created_at
        days=(now - ref).days
        if days <= 0: buckets["current"] += s.balance_due
        elif days <= 7: buckets["1_7_days"] += s.balance_due
        elif days <= 30: buckets["8_30_days"] += s.balance_due
        else: buckets["over_30_days"] += s.balance_due
        cid=s.customer_id or 0
        if cid not in by_customer:
            cust=db.get(Customer,cid) if cid else None
            by_customer[cid]={"customer_id":cid,"name":cust.name if cust else "Unknown","phone":cust.phone if cust else "","balance_due":Decimal("0"),"oldest_days":0}
        by_customer[cid]["balance_due"] += s.balance_due
        by_customer[cid]["oldest_days"] = max(by_customer[cid]["oldest_days"], max(0, days))
    return {"total_outstanding":sum(buckets.values(),Decimal("0")),"buckets":buckets,"customers":sorted(by_customer.values(),key=lambda x:x["balance_due"],reverse=True)}

# ---------------------------------------------------------------------------
# Sales Returns & Voids (with automatic Credit Clear)
# ---------------------------------------------------------------------------
@app.post("/api/v1/sales/{sid}/return")
def return_sale(sid:int, data:SaleReturnIn, request:Request, db:Session=Depends(get_db), user:User=Depends(manager_user)):
    sale=db.query(Sale).filter(Sale.id==sid).with_for_update().first()
    if not sale: raise HTTPException(404,"Sale not found")
    if sale.voided_at: raise HTTPException(409,"Cannot return items from a voided sale")
    sale_items_by_pid={i.product_id: i for i in sale.items}
    total_refund=Decimal("0.00")
    ret=SaleReturn(sale_id=sale.id,returned_by=user.id,approved_by=user.id,total_refund=Decimal("0.00"),refund_method=data.refund_method,reason=data.reason)
    db.add(ret); db.flush()
    for line in data.items:
        si=sale_items_by_pid.get(line.product_id)
        if not si or line.quantity > si.quantity:
            raise HTTPException(400, f"Invalid return quantity for product {line.product_id}")
        p=db.query(Product).filter(Product.id==line.product_id).with_for_update().first()
        if p:
            p.quantity += line.quantity
            db.add(StockMovement(product_id=p.id,movement_type="return",quantity=line.quantity,note=f"Return {sale.receipt_no}",user_id=user.id))
        line_total=(si.unit_price * line.quantity).quantize(Decimal("0.01"))
        total_refund += line_total
        db.add(SaleReturnItem(return_id=ret.id,product_id=line.product_id,quantity=line.quantity,unit_price=si.unit_price,line_total=line_total))
    ret.total_refund=total_refund
    # Clear out credit balance when returned
    credit_cleared=Decimal("0.00")
    if sale.balance_due > 0:
        credit_cleared=min(sale.balance_due, total_refund)
        sale.balance_due -= credit_cleared
        if sale.balance_due == 0:
            sale.credit_status="returned" if total_refund >= sale.total else "paid"
    log_audit(db, user.id, "sale_return", "sale", sale.id, f"Returned {total_refund} on {sale.receipt_no}, credit cleared {credit_cleared}", _client_ip(request))
    db.commit()
    return {"return_id":ret.id,"sale_id":sale.id,"total_refund":total_refund,"credit_cleared":credit_cleared,"remaining_balance_due":sale.balance_due}

@app.post("/api/v1/sales/{sid}/void")
def void_sale(sid:int, data:SaleVoidIn, request:Request, db:Session=Depends(get_db), user:User=Depends(manager_user)):
    sale=db.query(Sale).filter(Sale.id==sid).with_for_update().first()
    if not sale: raise HTTPException(404,"Sale not found")
    if sale.voided_at: raise HTTPException(409,"Sale is already voided")
    for si in sale.items:
        p=db.query(Product).filter(Product.id==si.product_id).with_for_update().first()
        if p:
            p.quantity += si.quantity
            db.add(StockMovement(product_id=p.id,movement_type="void",quantity=si.quantity,note=f"Void {sale.receipt_no}",user_id=user.id))
    sale.voided_at=datetime.utcnow()
    sale.voided_by=user.id
    sale.void_reason=data.reason
    sale.balance_due=Decimal("0.00")
    sale.credit_status="voided"
    log_audit(db, user.id, "sale_void", "sale", sale.id, f"Voided {sale.receipt_no}: {data.reason}", _client_ip(request))
    db.commit()
    return {"message":"Sale voided and stock restored","sale_id":sale.id,"receipt_no":sale.receipt_no}

# ---------------------------------------------------------------------------
# Suppliers & Audit Logs & CSV Exports
# ---------------------------------------------------------------------------
@app.get("/api/v1/suppliers")
def list_suppliers(db:Session=Depends(get_db), user:User=Depends(manager_user)):
    rows=db.query(Supplier).filter(Supplier.active.is_(True)).order_by(Supplier.name).all()
    out=[]
    for s in rows:
        bal=db.query(func.coalesce(func.sum(Purchase.balance_due),0)).filter(Purchase.supplier_id==s.id,Purchase.balance_due>0).scalar()
        out.append({"id":s.id,"name":s.name,"phone":s.phone,"email":s.email,"balance_due":Decimal(str(bal))})
    return out

@app.post("/api/v1/suppliers")
def create_supplier(data:SupplierIn, db:Session=Depends(get_db), user:User=Depends(manager_user)):
    s=Supplier(**data.model_dump()); db.add(s); db.commit(); db.refresh(s)
    return {"id":s.id,"name":s.name,"phone":s.phone,"balance_due":Decimal("0.00")}

@app.get("/api/v1/audit-logs")
def get_audit_logs(limit:int=Query(default=100,ge=1,le=500), db:Session=Depends(get_db), user:User=Depends(manager_user)):
    rows=db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit).all()
    return [{"id":a.id,"user_id":a.user_id,"action":a.action,"entity_type":a.entity_type,"entity_id":a.entity_id,"details":a.details,"ip_address":a.ip_address,"created_at":a.created_at} for a in rows]

@app.get("/api/v1/exports/{kind}")
def export_csv(kind:str, db:Session=Depends(get_db), user:User=Depends(manager_user)):
    import csv, io
    buf=io.StringIO()
    w=csv.writer(buf)
    if kind == "sales":
        w.writerow(["Receipt No","Date","Payment Method","Total","Paid","Balance Due","Status"])
        for s in db.query(Sale).order_by(Sale.created_at.desc()).limit(2000).all():
            w.writerow([s.receipt_no,s.created_at.isoformat(),s.payment_method,s.total,s.amount_paid,s.balance_due,s.credit_status])
    elif kind == "credit":
        w.writerow(["Customer","Phone","Receipt No","Total","Paid","Balance Due","Due Date","Status"])
        for s in db.query(Sale).filter(Sale.voided_at.is_(None),Sale.balance_due>0).order_by(Sale.created_at.asc()).all():
            c=db.get(Customer,s.customer_id) if s.customer_id else None
            w.writerow([c.name if c else "Unknown",c.phone if c else "",s.receipt_no,s.total,s.amount_paid,s.balance_due,s.due_date.isoformat() if s.due_date else "",s.credit_status])
    elif kind == "inventory":
        w.writerow(["SKU","Name","Category","Quantity","Cost Price","Selling Price","Reorder Level"])
        for p in db.query(Product).filter(Product.active.is_(True)).order_by(Product.name).all():
            w.writerow([p.sku,p.name,p.category,p.quantity,p.cost_price,p.selling_price,p.reorder_level])
    else:
        raise HTTPException(400,"Unsupported export kind")
    return Response(content=buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="shopdesk-{kind}.csv"'})

# ---------------------------------------------------------------------------
# In-app notifications + Web Push (VAPID)
# ---------------------------------------------------------------------------
def deliver_push(user_ids: list[int], payload: dict) -> None:
    """Background task: fan a notification out to every stored device of each user."""
    if not PUSH_ENABLED or not user_ids:
        return
    db = SessionLocal()
    try:
        subscriptions = db.query(PushSubscription).filter(PushSubscription.user_id.in_(user_ids)).all()
        for subscription in subscriptions:
            info = {"endpoint": subscription.endpoint, "keys": {"p256dh": subscription.p256dh, "auth": subscription.auth}}
            try:
                webpush(
                    subscription_info=info,
                    data=json.dumps(payload),
                    vapid_private_key=VAPID_PRIVATE_KEY,
                    vapid_claims={"sub": VAPID_SUBJECT},
                    timeout=15,
                )
                subscription.last_seen = datetime.utcnow()
            except WebPushException as exc:
                code = getattr(getattr(exc, "response", None), "status_code", None)
                if code in (404, 410):
                    # The browser revoked this subscription; stop storing it.
                    db.delete(subscription)
                else:
                    logger.warning("push delivery failed endpoint=%s status=%s", subscription.endpoint[:60], code)
            except Exception:
                logger.warning("push delivery error", exc_info=True)
        db.commit()
    finally:
        db.close()

def notify_roles(db: Session, roles: tuple[str, ...], title: str, body: str, kind: str, page: str, background: Optional[BackgroundTasks] = None) -> int:
    """Create one notification row per active recipient and queue a push to their devices."""
    recipients = db.query(User).filter(User.role.in_(roles), User.active.is_(True)).all()
    if not recipients:
        return 0
    for recipient in recipients:
        db.add(AppNotification(user_id=recipient.id, title=title[:160], body=body[:500], kind=kind, page=page))
    db.commit()
    if background is not None:
        background.add_task(
            deliver_push,
            [recipient.id for recipient in recipients],
            {"title": title[:120], "body": body[:300], "page": page, "kind": kind, "tag": kind},
        )
    return len(recipients)

@app.get("/api/v1/notifications")
def list_notifications(limit: int = Query(default=20, ge=1, le=50), db: Session = Depends(get_db), user: User = Depends(current_user)):
    query = db.query(AppNotification).filter(AppNotification.user_id == user.id)
    rows = query.order_by(AppNotification.created_at.desc()).limit(limit).all()
    unread = db.query(func.count(AppNotification.id)).filter(AppNotification.user_id == user.id, AppNotification.is_read.is_(False)).scalar()
    return {
        "unread": unread,
        "items": [
            {"id": n.id, "title": n.title, "body": n.body, "kind": n.kind, "page": n.page, "is_read": n.is_read, "created_at": n.created_at}
            for n in rows
        ],
    }

@app.post("/api/v1/notifications/read")
def read_notifications(data: NotificationReadIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    query = db.query(AppNotification).filter(AppNotification.user_id == user.id, AppNotification.is_read.is_(False))
    if data.ids:
        query = query.filter(AppNotification.id.in_(data.ids[:100]))
    updated = query.update({AppNotification.is_read: True}, synchronize_session=False)
    db.commit()
    return {"marked_read": updated}

@app.get("/api/v1/notifications/config")
def notifications_config(db: Session = Depends(get_db), user: User = Depends(current_user)):
    subscribed = db.query(func.count(PushSubscription.id)).filter(PushSubscription.user_id == user.id).scalar()
    return {
        "enabled": PUSH_ENABLED,
        "public_key": VAPID_PUBLIC_KEY if PUSH_ENABLED else "",
        "subscribed": bool(subscribed),
        "devices": subscribed,
    }

@app.post("/api/v1/notifications/subscribe")
def subscribe_push(data: PushSubscribeIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not PUSH_ENABLED:
        raise HTTPException(status_code=503, detail="Push notifications are not configured on this server")
    endpoint = data.endpoint.strip()
    # Only accept real push-service endpoints; this field is stored and called by the server.
    parsed = urlsplit(endpoint)
    if parsed.scheme != "https" or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Push endpoint must be an https URL")
    host = parsed.hostname.lower()
    if not any(host == suffix.lstrip(".") or host.endswith(suffix) for suffix in PUSH_HOST_SUFFIXES):
        logger.warning("push subscription rejected host=%s user=%s", host[:60], user.username)
        raise HTTPException(status_code=400, detail="This push service is not supported")
    existing = db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint).first()
    if existing:
        existing.user_id = user.id
        existing.p256dh = data.keys.p256dh
        existing.auth = data.keys.auth
        existing.last_seen = datetime.utcnow()
        existing.user_agent = request.headers.get("user-agent", "")[:255]
    else:
        db.add(PushSubscription(
            user_id=user.id,
            endpoint=endpoint,
            p256dh=data.keys.p256dh,
            auth=data.keys.auth,
            user_agent=request.headers.get("user-agent", "")[:255],
            last_seen=datetime.utcnow(),
        ))
    db.commit()
    # Cap stored devices per user and drop the oldest beyond the limit.
    devices = db.query(PushSubscription).filter(PushSubscription.user_id == user.id).order_by(PushSubscription.id.desc()).all()
    for stale in devices[5:]:
        db.delete(stale)
    db.commit()
    logger.info("push subscription stored user=%s devices=%s", user.username, min(len(devices), 5))
    return {"subscribed": True, "devices": min(len(devices), 5)}

@app.post("/api/v1/notifications/unsubscribe")
def unsubscribe_push(data: PushEndpointIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    removed = db.query(PushSubscription).filter(
        PushSubscription.endpoint == data.endpoint.strip(), PushSubscription.user_id == user.id
    ).delete(synchronize_session=False)
    db.commit()
    return {"subscribed": False, "removed": removed}

@app.post("/api/v1/notifications/test")
def test_notification(background: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(administrator)):
    db.add(AppNotification(user_id=user.id, title="Test notification", body="Push notifications are working on this device.", kind="test", page="Settings"))
    db.commit()
    background.add_task(
        deliver_push,
        [user.id],
        {"title": "ShopDesk test notification", "body": "Push notifications are working on this device.", "page": "Settings", "kind": "test", "tag": "test"},
    )
    return {"message": "Test notification sent", "push_enabled": PUSH_ENABLED}

@app.on_event("startup")
def seed_demo():
    db=SessionLocal()
    try:
        # One-time compatibility migration: the former Owner role becomes Shop Manager.
        db.query(User).filter(User.role == "owner").update({User.role: "manager"})
        db.commit()
        if not db.query(User).first():
            if IS_PRODUCTION:
                bootstrap_password = os.getenv("BOOTSTRAP_ADMIN_PASSWORD", "")
                if password_is_strong(bootstrap_password):
                    db.add(User(username="admin", full_name="Administrator", role="admin", password_hash=pwd.hash(bootstrap_password)))
                    db.commit()
                    logger.info("Bootstrap administrator account created")
                else:
                    logger.error("No accounts exist. Set BOOTSTRAP_ADMIN_PASSWORD to a strong value (10+ characters) and restart.")
            elif ENVIRONMENT == "development":
                db.add(User(username="admin",full_name="Administrator",role="admin",password_hash=pwd.hash(os.getenv("SEED_ADMIN_PASSWORD","Admin123!"))))
                db.add(User(username="manager",full_name="Shop Manager",role="manager",password_hash=pwd.hash(os.getenv("SEED_MANAGER_PASSWORD","ChangeMe123!"))))
                db.add(User(username="cashier",full_name="Shop Cashier",role="cashier",password_hash=pwd.hash(os.getenv("SEED_CASHIER_PASSWORD", "Cashier123!"))))
                db.commit()
        if not db.query(Product).first() and ENVIRONMENT == "development":
            demo=[("Nshima Mealie Meal 25kg","SKU-001","Groceries",185,220,18,5),("Cooking Oil 2L","SKU-002","Groceries",55,68,24,6),("Sugar 1kg","SKU-003","Groceries",23,28,30,8),("Rice 5kg","SKU-004","Groceries",105,125,12,4),("Soft Drink 500ml","SKU-005","Beverages",12,18,48,12),("Bread","SKU-006","Bakery",14,18,20,5)]
            for n,sku,c,cp,sp,q,r in demo:
                p=Product(name=n,sku=sku,category=c,cost_price=cp,selling_price=sp,quantity=q,reorder_level=r); db.add(p); db.flush(); db.add(StockMovement(product_id=p.id,movement_type="opening",quantity=q,note="Demo opening stock",user_id=1))
            db.commit()
    finally: db.close()

# Serve the built PWA from the same origin as the API when a production build exists.
# This removes cross-origin requests entirely and lets one free hosting service run the shop.
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
