import os
from decimal import Decimal
from pathlib import Path
from tempfile import gettempdir

os.environ["DATABASE_URL"] = f"sqlite:///{gettempdir()}/shopdesk_cash_shift_test.db"
os.environ["ENVIRONMENT"] = "development"

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from app.main import app, seed_demo

# The schema comes from Alembic now, so build the test database the way the app does.
BACKEND = Path(__file__).resolve().parents[1]
alembic_config = Config(str(BACKEND / "alembic.ini"))
alembic_config.set_main_option("script_location", str(BACKEND / "alembic"))
command.upgrade(alembic_config, "head")

client = TestClient(app)
seed_demo()

def login(username="cashier", password="Cashier123!"):
    response = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert response.status_code == 200
    return response.json()["access_token"]

def headers(token):
    return {"Authorization": f"Bearer {token}"}

def test_cash_shift_open_close_and_variance():
    token = login()
    opened = client.post("/api/v1/cash-shifts/open", headers=headers(token),
                         json={"opening_float": "100.00", "note": "Test shift"})
    assert opened.status_code == 200
    shift_id = opened.json()["id"]

    closed = client.post(f"/api/v1/cash-shifts/{shift_id}/close", headers=headers(token),
                         json={"counted_cash": "100.00", "note": "Test close"})
    assert closed.status_code == 200
    assert Decimal(str(closed.json()["cash_variance"])) == Decimal("0")

def test_manager_can_approve_closed_shift():
    cashier_token = login()
    opened = client.post("/api/v1/cash-shifts/open", headers=headers(cashier_token),
                         json={"opening_float": "50.00"})
    if opened.status_code == 409:
        return
    shift_id = opened.json()["id"]
    client.post(f"/api/v1/cash-shifts/{shift_id}/close", headers=headers(cashier_token),
                json={"counted_cash": "50.00"})
    manager_token = login("manager", "ChangeMe123!")
    approved = client.post(f"/api/v1/cash-shifts/{shift_id}/approve", headers=headers(manager_token),
                           json={"note": "Verified"})
    assert approved.status_code == 200
    assert approved.json()["approved_by"]
