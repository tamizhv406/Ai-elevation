"""interior_designs

Revision ID: a4f8d2c19e01
Revises: 9b2c4e8a1d30
Create Date: 2026-12-15 20:20:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a4f8d2c19e01"
down_revision: Union[str, Sequence[str], None] = "9b2c4e8a1d30"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create interior_designs table."""
    op.create_table(
        "interior_designs",
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("structure_version_id", sa.String(length=36), nullable=False),
        sa.Column("rooms_json", sa.JSON(), nullable=False),
        sa.Column("elements_json", sa.JSON(), nullable=False),
        sa.Column("updated_by", sa.String(length=36), nullable=True),
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name=op.f("fk_interior_designs_project_id_projects"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["structure_version_id"],
            ["structure_versions.id"],
            name=op.f("fk_interior_designs_structure_version_id_structure_versions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["updated_by"], ["users.id"], name=op.f("fk_interior_designs_updated_by_users"), ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_interior_designs")),
        sa.UniqueConstraint("project_id", "structure_version_id", name="uq_interior_project_structure"),
    )
    with op.batch_alter_table("interior_designs", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_interior_designs_project_id"), ["project_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_interior_designs_structure_version_id"), ["structure_version_id"], unique=False)


def downgrade() -> None:
    """Drop interior_designs table."""
    with op.batch_alter_table("interior_designs", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_interior_designs_structure_version_id"))
        batch_op.drop_index(batch_op.f("ix_interior_designs_project_id"))
    op.drop_table("interior_designs")
