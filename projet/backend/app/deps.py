from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .db import SessionLocal, User
from .security import read_token


def db_dep():
    with SessionLocal() as db:
        yield db


class Auth:
    def __init__(self, user_id: str, tenant_id: str):
        self.user_id, self.tenant_id = user_id, tenant_id


def auth_dep(request: Request, db: Session = Depends(db_dep)) -> Auth:
    h = request.headers.get("authorization", "")
    claims = read_token(h[7:]) if h.lower().startswith("bearer ") else None
    if not claims or claims.get("scope"):
        raise HTTPException(401, "Session expirée ou invalide")
    u = db.get(User, claims["sub"])
    if not u or u.tenant_id != claims["tid"]:
        raise HTTPException(401, "Compte introuvable")
    return Auth(u.id, u.tenant_id)
