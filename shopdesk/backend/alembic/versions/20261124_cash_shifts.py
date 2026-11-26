"""Historical: cashier cash shifts are part of the baseline

Cash shifts and ``sales.shift_id`` were once added by an ad-hoc revision that assumed the
tables already existed, because the schema used to be created by
``Base.metadata.create_all()`` at import time. The baseline revision now creates both, so
this revision is deliberately a no-op.

It is kept rather than deleted so that any database already stamped at revision
``20261124_shift`` stays valid and needs no re-stamping. Never remove it from a deployed
database's history.

Revision ID: 20261124_shift
Revises: 20261126_baseline
"""
from alembic import op  # noqa: F401  (kept so the file mirrors normal revisions)
import sqlalchemy as sa  # noqa: F401


revision = "20261124_shift"
down_revision = "20261126_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
