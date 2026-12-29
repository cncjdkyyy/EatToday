"""SQLAlchemy 数据模型与数据库连接：用户、会话、菜品、收藏、饮食记录、餐单与房间。"""

import os
from sqlalchemy import (
    Column,
    Integer,
    String,
    JSON,
    create_engine,
    ForeignKey,
    UniqueConstraint,
    select,
)
from sqlalchemy.orm import declarative_base, sessionmaker
from .rules import seed, check
from .nutrition import table as nutrition_table

Base = declarative_base()


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True)
    username = Column(String(64), unique=True, nullable=False)
    password_hash = Column(String(200), nullable=False)
    preferences = Column(JSON, default=dict)
    restrictions = Column(JSON, default=list)


class Token(Base):
    __tablename__ = "sessions"
    id = Column(String(64), primary_key=True)
    user_id = Column(ForeignKey("users.id"))
    expires = Column(Integer)


class Recovery(Base):
    __tablename__ = "recoveries"
    user_id = Column(ForeignKey("users.id"), primary_key=True)
    question = Column(String(120), nullable=False)
    answer_hash = Column(String(200), nullable=False)


class Dish(Base):
    __tablename__ = "dishes"
    id = Column(Integer, primary_key=True)
    name = Column(String(80), unique=True)
    price = Column(Integer, nullable=False)
    category = Column(String(40))
    taste = Column(String(40))
    cuisine = Column(String(40))
    ingredients = Column(JSON)
    nutrition = Column(JSON, nullable=True)


class Favorite(Base):
    __tablename__ = "favorites"
    user_id = Column(ForeignKey("users.id"), primary_key=True)
    dish_id = Column(ForeignKey("dishes.id"), primary_key=True)


class Record(Base):
    __tablename__ = "diet_records"
    id = Column(Integer, primary_key=True)
    user_id = Column(ForeignKey("users.id"), index=True)
    record_date = Column(String(10), index=True)
    details = Column(JSON)
    request_id = Column(String(64), nullable=True)
    __table_args__ = (UniqueConstraint("user_id", "request_id"),)


class PersonalMeal(Base):
    __tablename__ = "personal_meals"
    id = Column(Integer, primary_key=True)
    user_id = Column(ForeignKey("users.id"), nullable=False, index=True)
    request_id = Column(String(64), nullable=False)
    snapshot = Column(JSON, nullable=False)
    version = Column(Integer, nullable=False, default=1)
    __table_args__ = (UniqueConstraint("user_id", "request_id"),)
    __mapper_args__ = {"version_id_col": version}


class Room(Base):
    __tablename__ = "rooms"
    id = Column(Integer, primary_key=True)
    owner_id = Column(ForeignKey("users.id"))
    invite_code = Column(String(10), unique=True)
    snapshot_version = Column(Integer, nullable=False)
    state = Column(JSON)
    __mapper_args__ = {"version_id_col": snapshot_version}


class OCR(Base):
    __tablename__ = "ocr_results"
    id = Column(Integer, primary_key=True)
    user_id = Column(ForeignKey("users.id"))
    data = Column(JSON)


engine = create_engine(
    os.getenv("DATABASE_URL", "sqlite:///eat.db"), pool_pre_ping=True
)
Session = sessionmaker(engine, expire_on_commit=False)


class RoomSummary(Base):
    __tablename__ = "room_summaries"
    archive_key = Column(String(40), primary_key=True)
    user_id = Column(ForeignKey("users.id"), primary_key=True)
    counts = Column(JSON, nullable=False)


def init():
    Base.metadata.create_all(engine)
    with Session.begin() as db:
        if not db.scalar(select(Dish.id)):
            db.add_all(Dish(**d) for d in seed())
            db.flush()
        from .food_catalog import extras

        names = set(db.scalars(select(Dish.name)))
        for row in extras():
            if row["name"] not in names:
                db.add(
                    Dish(
                        **{
                            k: row[k]
                            for k in (
                                "name",
                                "price",
                                "category",
                                "cuisine",
                                "taste",
                                "ingredients",
                                "nutrition",
                            )
                        }
                    )
                )
        db.flush()
        table = nutrition_table()
        dishes = {}
        for dish in db.scalars(select(Dish)):
            current = dish.nutrition or {}
            target = table.get(dish.name)
            if target and any(
                current.get(k) is None
                for k in ("source", "protein_g", "fat_g", "carbs_g")
            ):
                dish.nutrition = target
            dishes[dish.id] = dish
        for record in db.scalars(select(Record)):
            details = dict(record.details or {})
            dish = dishes.get(details.get("dish_id"))
            n = (dish.nutrition or {}) if dish else {}
            if not n.get("source"):
                continue
            portion = details.get("portion") or 0
            changed = False
            for source_key, record_key in (
                ("energy_kcal", "estimated_kcal"),
                ("protein_g", "protein_g"),
                ("fat_g", "fat_g"),
                ("carbs_g", "carbs_g"),
            ):
                if details.get(record_key) is None and n.get(source_key) is not None:
                    details[record_key] = round(n[source_key] * portion / 100, 1)
                    changed = True
            if details.get("source") is None:
                details["source"] = n["source"]
                changed = True
            if changed:
                record.details = details


def menu(db):
    from .food_catalog import metadata

    return [
        {
            **{c.name: getattr(d, c.name) for c in Dish.__table__.columns},
            **metadata(dict(name=d.name)),
        }
        for d in db.scalars(select(Dish).order_by(Dish.id))
    ]


def owned(db, model, i, u):
    row = db.get(model, i)
    check(row and row.user_id == u.id, "找不到记录", 404)
    return row


def session():
    with Session() as db:
        yield db
