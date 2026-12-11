"""AWS Lambda entry point. API Gateway (HTTP API, payload format 2.0) to ASGI through Mangum.

The app and its DynamoDB client are built once per execution environment, at import, so warm
invocations reuse them.
"""

from __future__ import annotations

from mangum import Mangum

from .app import create_app

app = create_app()
handler = Mangum(app, lifespan="off")
