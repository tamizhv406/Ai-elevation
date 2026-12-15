"""design_feedback_and_templates

Revision ID: 9b2c4e8a1d30
Revises: f46e41ef804f
Create Date: 2026-12-15 18:10:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "9b2c4e8a1d30"
down_revision: Union[str, Sequence[str], None] = "f46e41ef804f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create design_feedback and design_templates tables."""
    op.create_table(
        "design_feedback",
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("elevation_id", sa.String(length=36), nullable=False),
        sa.Column("recipe_id", sa.String(length=40), nullable=True),
        sa.Column("value", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.ForeignKeyConstraint(["elevation_id"], ["elevations.id"], name=op.f("fk_design_feedback_elevation_id_elevations"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name=op.f("fk_design_feedback_project_id_projects"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_design_feedback_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_design_feedback")),
        sa.UniqueConstraint("user_id", "elevation_id", name="uq_design_feedback_user_elevation"),
    )
    with op.batch_alter_table("design_feedback", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_design_feedback_elevation_id"), ["elevation_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_design_feedback_project_id"), ["project_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_design_feedback_user_id"), ["user_id"], unique=False)

    op.create_table(
        "design_templates",
        sa.Column("owner_id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("recipe_params", sa.JSON(), nullable=False),
        sa.Column("zone_choices", sa.JSON(), nullable=False),
        sa.Column("custom_elements", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], name=op.f("fk_design_templates_owner_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_design_templates")),
    )
    with op.batch_alter_table("design_templates", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_design_templates_owner_id"), ["owner_id"], unique=False)


def downgrade() -> None:
    """Drop design_templates and design_feedback tables."""
    with op.batch_alter_table("design_templates", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_design_templates_owner_id"))
    op.drop_table("design_templates")

    with op.batch_alter_table("design_feedback", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_design_feedback_user_id"))
        batch_op.drop_index(batch_op.f("ix_design_feedback_project_id"))
        batch_op.drop_index(batch_op.f("ix_design_feedback_elevation_id"))
    op.drop_table("design_feedback")
