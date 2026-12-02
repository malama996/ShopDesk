"""Enterprise: customers, credit ledger, returns, supplier payables, audit logs, and token_version

Revision ID: 20261202_enterprise
Revises: 20261126_baseline
"""
from alembic import op
import sqlalchemy as sa


revision = "20261202_enterprise"
down_revision = "20261124_shift"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "customers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("phone", sa.String(length=40), nullable=False, server_default=""),
        sa.Column("email", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("address", sa.String(length=250), nullable=False, server_default=""),
        sa.Column("credit_limit", sa.Numeric(12, 2), nullable=False, server_default="0"),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("note", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_customers_name", "customers", ["name"])
    op.create_index("ix_customers_phone", "customers", ["phone"])

    op.create_table(
        "suppliers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("phone", sa.String(length=40), nullable=False, server_default=""),
        sa.Column("email", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("address", sa.String(length=250), nullable=False, server_default=""),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("note", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_suppliers_name", "suppliers", ["name"])

    op.create_table(
        "audit_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("action", sa.String(length=80), nullable=False),
        sa.Column("entity_type", sa.String(length=50), nullable=False),
        sa.Column("entity_id", sa.Integer(), nullable=True),
        sa.Column("details", sa.String(length=1000), nullable=False, server_default=""),
        sa.Column("ip_address", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_audit_logs_user_id", "audit_logs", ["user_id"])
    op.create_index("ix_audit_logs_action", "audit_logs", ["action"])
    op.create_index("ix_audit_logs_entity_type", "audit_logs", ["entity_type"])
    op.create_index("ix_audit_logs_created_at", "audit_logs", ["created_at"])

    op.create_table(
        "login_attempts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("key", sa.String(length=160), nullable=False),
        sa.Column("attempted_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_login_attempts_key", "login_attempts", ["key"])
    op.create_index("ix_login_attempts_attempted_at", "login_attempts", ["attempted_at"])

    op.add_column("users", sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"))

    op.add_column("sales", sa.Column("amount_paid", sa.Numeric(12, 2), nullable=False, server_default="0"))
    op.add_column("sales", sa.Column("balance_due", sa.Numeric(12, 2), nullable=False, server_default="0"))
    op.add_column("sales", sa.Column("credit_status", sa.String(length=20), nullable=False, server_default="paid"))
    op.add_column("sales", sa.Column("due_date", sa.DateTime(), nullable=True))
    op.add_column("sales", sa.Column("customer_id", sa.Integer(), nullable=True))
    op.add_column("sales", sa.Column("voided_at", sa.DateTime(), nullable=True))
    op.add_column("sales", sa.Column("voided_by", sa.Integer(), nullable=True))
    op.add_column("sales", sa.Column("void_reason", sa.String(length=250), nullable=False, server_default=""))
    op.create_index("ix_sales_credit_status", "sales", ["credit_status"])
    op.create_index("ix_sales_due_date", "sales", ["due_date"])
    op.create_index("ix_sales_customer_id", "sales", ["customer_id"])

    op.add_column("expenses", sa.Column("payment_method", sa.String(length=30), nullable=False, server_default="Cash"))
    op.add_column("expenses", sa.Column("shift_id", sa.Integer(), nullable=True))

    op.add_column("purchases", sa.Column("supplier_id", sa.Integer(), nullable=True))
    op.add_column("purchases", sa.Column("amount_paid", sa.Numeric(12, 2), nullable=False, server_default="0"))
    op.add_column("purchases", sa.Column("balance_due", sa.Numeric(12, 2), nullable=False, server_default="0"))
    op.add_column("purchases", sa.Column("payment_status", sa.String(length=20), nullable=False, server_default="paid"))
    op.add_column("purchases", sa.Column("due_date", sa.DateTime(), nullable=True))
    op.create_index("ix_purchases_supplier_id", "purchases", ["supplier_id"])
    op.create_index("ix_purchases_payment_status", "purchases", ["payment_status"])

    op.create_table(
        "credit_payments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("customer_id", sa.Integer(), sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("sale_id", sa.Integer(), sa.ForeignKey("sales.id"), nullable=True),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("payment_method", sa.String(length=30), nullable=False, server_default="Cash"),
        sa.Column("received_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("shift_id", sa.Integer(), sa.ForeignKey("cash_shifts.id"), nullable=True),
        sa.Column("note", sa.String(length=250), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_credit_payments_customer_id", "credit_payments", ["customer_id"])
    op.create_index("ix_credit_payments_sale_id", "credit_payments", ["sale_id"])
    op.create_index("ix_credit_payments_created_at", "credit_payments", ["created_at"])

    op.create_table(
        "sale_returns",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("sale_id", sa.Integer(), sa.ForeignKey("sales.id"), nullable=False),
        sa.Column("returned_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("approved_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("total_refund", sa.Numeric(12, 2), nullable=False),
        sa.Column("refund_method", sa.String(length=30), nullable=False, server_default="Cash"),
        sa.Column("reason", sa.String(length=250), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_sale_returns_sale_id", "sale_returns", ["sale_id"])
    op.create_index("ix_sale_returns_created_at", "sale_returns", ["created_at"])

    op.create_table(
        "sale_return_items",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("return_id", sa.Integer(), sa.ForeignKey("sale_returns.id"), nullable=False),
        sa.Column("product_id", sa.Integer(), sa.ForeignKey("products.id"), nullable=False),
        sa.Column("quantity", sa.Numeric(12, 3), nullable=False),
        sa.Column("unit_price", sa.Numeric(12, 2), nullable=False),
        sa.Column("line_total", sa.Numeric(12, 2), nullable=False),
    )

    op.create_table(
        "supplier_payments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("supplier_id", sa.Integer(), sa.ForeignKey("suppliers.id"), nullable=False),
        sa.Column("purchase_id", sa.Integer(), sa.ForeignKey("purchases.id"), nullable=True),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("payment_method", sa.String(length=30), nullable=False, server_default="Cash"),
        sa.Column("paid_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("note", sa.String(length=250), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_supplier_payments_supplier_id", "supplier_payments", ["supplier_id"])
    op.create_index("ix_supplier_payments_purchase_id", "supplier_payments", ["purchase_id"])
    op.create_index("ix_supplier_payments_created_at", "supplier_payments", ["created_at"])


def downgrade() -> None:
    op.drop_table("supplier_payments")
    op.drop_table("sale_return_items")
    op.drop_table("sale_returns")
    op.drop_table("credit_payments")
    op.drop_column("purchases", "due_date")
    op.drop_column("purchases", "payment_status")
    op.drop_column("purchases", "balance_due")
    op.drop_column("purchases", "amount_paid")
    op.drop_column("purchases", "supplier_id")
    op.drop_column("expenses", "shift_id")
    op.drop_column("expenses", "payment_method")
    op.drop_column("sales", "void_reason")
    op.drop_column("sales", "voided_by")
    op.drop_column("sales", "voided_at")
    op.drop_column("sales", "customer_id")
    op.drop_column("sales", "due_date")
    op.drop_column("sales", "credit_status")
    op.drop_column("sales", "balance_due")
    op.drop_column("sales", "amount_paid")
    op.drop_column("users", "token_version")
    op.drop_table("login_attempts")
    op.drop_table("audit_logs")
    op.drop_table("suppliers")
    op.drop_table("customers")
