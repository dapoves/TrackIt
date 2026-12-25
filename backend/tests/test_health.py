from fastapi.testclient import TestClient

from app.main import app
from app.parsers.base import BrokerType

client = TestClient(app)


def test_health_endpoint_returns_supported_brokers() -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200

    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "trackit-backend"
    assert body["default_base_currency"] == "EUR"
    assert set(body["supported_brokers"]) == {broker.value for broker in BrokerType}
