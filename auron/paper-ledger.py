"""AURON's durable confirmation/reconciliation model. Simulation only.
No exchange credentials, network calls, or order submission are included.
"""
import json
import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS paper_submission (
    client_id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    offer_id TEXT NOT NULL,
    instrument TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('CLAIMED','UNKNOWN','ACCEPTED','FILLED','REJECTED','CANCELED')),
    UNIQUE (owner, offer_id)
);
"""
FINAL = frozenset({"FILLED", "REJECTED", "CANCELED"})


def connect(path):
    db = sqlite3.connect(path, isolation_level=None, timeout=5)
    db.executescript(SCHEMA)
    return db


def claim(db, *, owner, authorized_owner, offer_id, client_id, exact_snapshot, expires, now):
    """Claim once before attempting a simulated send. Never reset a claim to retry."""
    if not owner or owner != authorized_owner:
        return "UNAUTHORIZED"
    if not isinstance(exact_snapshot, dict) or exact_snapshot.get("mode") != "PAPER":
        return "PAPER_ONLY"
    if exact_snapshot.get("offerId") != offer_id or exact_snapshot.get("expiresAt") != expires:
        return "OFFER_CHANGED"
    snapshot = json.dumps(exact_snapshot, sort_keys=True, separators=(",", ":"), allow_nan=False)
    instrument = exact_snapshot["pair"]
    db.execute("BEGIN IMMEDIATE")
    try:
        row = db.execute("SELECT snapshot,state FROM paper_submission WHERE owner=? AND offer_id=?",
                         (owner, offer_id)).fetchone()
        if row:
            result = row[1] if row[0] == snapshot else "OFFER_CHANGED"
            db.commit()
            return result
        if expires <= now:
            db.commit()
            return "EXPIRED"
        try:
            db.execute("INSERT INTO paper_submission VALUES (?,?,?,?,?,'CLAIMED')",
                       (client_id, owner, offer_id, instrument, snapshot))
        except sqlite3.IntegrityError:
            db.rollback()
            return "ID_COLLISION"
        db.commit()
        return "MAY_ATTEMPT_ONCE_PAPER"
    except BaseException:
        db.rollback()
        raise


def mark_unknown(db, *, owner, client_id):
    db.execute("UPDATE paper_submission SET state='UNKNOWN' WHERE owner=? AND client_id=? AND state='CLAIMED'",
               (owner, client_id))


def reconcile(db, *, owner, client_id, instrument, lookup, outcome=None):
    """Use only the original ID+instrument. NOT_FOUND is not permission to resend."""
    db.execute("BEGIN IMMEDIATE")
    try:
        row = db.execute("SELECT instrument,state FROM paper_submission WHERE owner=? AND client_id=?",
                         (owner, client_id)).fetchone()
        if not row or row[0] != instrument:
            db.rollback()
            return "MISMATCH"
        state = row[1]
        if state in FINAL:
            db.commit()
            return state
        if lookup == "FOUND" and outcome in FINAL.union({"ACCEPTED"}):
            state = outcome
        elif lookup in {"NOT_FOUND", "TIMEOUT"} and state != "ACCEPTED":
            state = "UNKNOWN"
        db.execute("UPDATE paper_submission SET state=? WHERE owner=? AND client_id=?",
                   (state, owner, client_id))
        db.commit()
        return state
    except BaseException:
        db.rollback()
        raise


if __name__ == "__main__":
    from pathlib import Path
    from tempfile import TemporaryDirectory
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "paper.db"
        args = dict(owner="test-owner", authorized_owner="test-owner", offer_id="offer1",
                    client_id="paper1", exact_snapshot=dict(mode="PAPER", pair="BTC-EUR", price="20",
                        offerId="offer1", expiresAt=200), expires=200, now=100)
        connect(path).close()
        gate = Barrier(2)

        def race(client_id):
            conn = connect(path)
            gate.wait()
            result = claim(conn, **dict(args, client_id=client_id))
            conn.close()
            return result

        with ThreadPoolExecutor(2) as pool:
            outcomes = list(pool.map(race, ["paper1", "paper2"]))
        assert sorted(outcomes) == ["CLAIMED", "MAY_ATTEMPT_ONCE_PAPER"], outcomes

        db = connect(path)  # Simulate restart after send, with no response persisted.
        authorized_client = db.execute("SELECT client_id FROM paper_submission").fetchone()[0]
        fake_broker = {(authorized_client, "BTC-EUR"): "FILLED"}
        mark_unknown(db, owner="test-owner", client_id=authorized_client)
        params = dict(owner="test-owner", client_id=authorized_client, instrument="BTC-EUR")
        assert reconcile(db, **params, lookup="NOT_FOUND") == "UNKNOWN"
        assert claim(db, **dict(args, client_id="newID")) == "UNKNOWN"
        assert reconcile(db, **dict(params, instrument="ETH-EUR"), lookup="FOUND",
                         outcome="FILLED") == "MISMATCH"
        assert reconcile(db, **params, lookup="FOUND",
                         outcome=fake_broker[(authorized_client, "BTC-EUR")]) == "FILLED"
        assert claim(db, **dict(args, client_id="anotherID")) == "FILLED"
        assert reconcile(db, **params, lookup="TIMEOUT") == "FILLED"
        assert claim(db, **dict(args, exact_snapshot=dict(args["exact_snapshot"], price="21"))) == "OFFER_CHANGED"
        assert claim(db, **dict(args, authorized_owner="wrong")) == "UNAUTHORIZED"
        assert claim(db, **dict(args, offer_id="offer2", client_id="paper3", now=200,
                               exact_snapshot=dict(args["exact_snapshot"], offerId="offer2"))) == "EXPIRED"
        assert claim(db, **dict(args, exact_snapshot=dict(args["exact_snapshot"], mode="LIVE"))) == "PAPER_ONLY"
        assert db.execute("SELECT count(*) FROM paper_submission").fetchone()[0] == 1
        db.close()
    print("PASS: concurrent, restart, response-lost fill, reconciliation, expiry, auth, PAPER guard")
