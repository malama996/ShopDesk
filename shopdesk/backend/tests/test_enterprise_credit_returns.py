import os
from decimal import Decimal
from pathlib import Path
from tempfile import gettempdir

db_path = Path(gettempdir()) / "shopdesk_enterprise_test.db"
if db_path.exists():
    db_path.unlink()

os.environ["DATABASE_URL"] = f"sqlite:///{db_path}"
os.environ["ENVIRONMENT"] = "development"

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from app.main import app, seed_demo

BACKEND = Path(__file__).resolve().parents[1]
alembic_config = Config(str(BACKEND / "alembic.ini"))
alembic_config.set_main_option("script_location", str(BACKEND / "alembic"))
command.upgrade(alembic_config, "head")

client = TestClient(app)


def login(username: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_credit_sale_return_clears_credit_and_audit():
    seed_demo()
    admin_token = login("admin", "Admin123!")
    cashier_token = login("cashier", "Cashier123!")

    # 1. Create a customer with credit limit 500
    c_res = client.post(
        "/api/v1/customers",
        json={"name": "Mwamba Banda", "phone": "0977000111", "credit_limit": 500},
        headers=auth(admin_token),
    )
    assert c_res.status_code == 200, c_res.text
    cust_id = c_res.json()["id"]

    # 2. Get first product
    prods = client.get("/api/v1/products", headers=auth(cashier_token)).json()
    p = prods[0]
    qty = 2
    expected_total = Decimal(str(p["selling_price"])) * qty

    # 3. Record a Credit sale with partial payment (20)
    s_res = client.post(
        "/api/v1/sales",
        json={
            "items": [{"product_id": p["id"], "quantity": qty}],
            "payment_method": "Credit",
            "customer_id": cust_id,
            "amount_paid": 20,
        },
        headers=auth(cashier_token),
    )
    assert s_res.status_code == 200, s_res.text
    sale_data = s_res.json()
    assert Decimal(str(sale_data["balance_due"])) == expected_total - Decimal("20")
    assert sale_data["credit_status"] == "partial"

    # 4. Return 1 unit -> should restock and clear out credit balance
    r_res = client.post(
        f"/api/v1/sales/{sale_data['id']}/return",
        json={
            "items": [{"product_id": p["id"], "quantity": 1}],
            "refund_method": "Credit Clear",
            "reason": "Damaged item",
        },
        headers=auth(admin_token),
    )
    assert r_res.status_code == 200, r_res.text
    ret = r_res.json()
    assert Decimal(str(ret["credit_cleared"])) > 0

    # 5. Pay remaining balance
    rem = Decimal(str(ret["remaining_balance_due"]))
    if rem > 0:
        # Open cash shift first for cash payment
        client.post("/api/v1/cash-shifts/open", json={"opening_float": 100}, headers=auth(cashier_token))
        pay_res = client.post(
            f"/api/v1/customers/{cust_id}/payments",
            json={"amount": float(rem), "payment_method": "Cash", "note": "Final settlement"},
            headers=auth(cashier_token),
        )
        assert pay_res.status_code == 200, pay_res.text
        assert Decimal(str(pay_res.json()["new_balance"])) == Decimal("0")

    # 6. Check credit aging & CSV export & audit logs
    aging = client.get("/api/v1/reports/credit-aging", headers=auth(admin_token))
    assert aging.status_code == 200
    csv_res = client.get("/api/v1/exports/credit", headers=auth(admin_token))
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers["content-type"]
    logs = client.get("/api/v1/audit-logs", headers=auth(admin_token))
    assert logs.status_code == 200
    assert len(logs.json()) >= 2


def test_user_update_and_token_revocation():
    seed_demo()
    admin_token = login("admin", "Admin123!")
    # Create a temp user
    u_res = client.post(
        "/api/v1/users",
        json={"username": "tempstaff", "full_name": "Temp Staff", "password": "TempUser123!", "role": "cashier"},
        headers=auth(admin_token),
    )
    assert u_res.status_code == 200, u_res.text
    uid = u_res.json()["id"]

    # Login as tempstaff
    staff_token = login("tempstaff", "TempUser123!")
    assert client.get("/api/v1/auth/me", headers=auth(staff_token)).status_code == 200

    # Deactivate tempstaff -> token must be revoked immediately
    patch_res = client.patch(f"/api/v1/users/{uid}", json={"active": False}, headers=auth(admin_token))
    assert patch_res.status_code == 200
    assert client.get("/api/v1/auth/me", headers=auth(staff_token)).status_code == 401
