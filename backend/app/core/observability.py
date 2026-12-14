"""Optional Sentry error tracking and OpenTelemetry tracing setup.

All third-party SDK imports are guarded so the application runs cleanly even when
optional observability packages or environment variables are not configured.
"""
from __future__ import annotations

import logging
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any

from app.core.config import Settings, get_settings

if TYPE_CHECKING:
    from fastapi import FastAPI

log = logging.getLogger("app.observability")


class _NoopSpan:
    def set_attribute(self, _key: str, _value: Any) -> None:
        return None


class _NoopTracer:
    @contextmanager
    def start_as_current_span(self, _name: str, **_kwargs: Any):
        yield _NoopSpan()


def get_tracer(name: str = "app") -> Any:
    try:
        from opentelemetry import trace

        return trace.get_tracer(name)
    except ImportError:
        return _NoopTracer()


def init_sentry(settings: Settings) -> bool:
    dsn = (settings.sentry_dsn or "").strip()
    if not dsn:
        return False
    try:
        import sentry_sdk
    except ImportError:
        log.warning("SENTRY_DSN is set but sentry-sdk is not installed; skipping Sentry setup")
        return False

    integrations: list[Any] = []
    try:
        from sentry_sdk.integrations.fastapi import FastApiIntegration

        integrations.append(FastApiIntegration())
    except ImportError:
        pass
    try:
        from sentry_sdk.integrations.sqlalchemy import SqlalchemyIntegration

        integrations.append(SqlalchemyIntegration())
    except ImportError:
        pass

    sentry_sdk.init(
        dsn=dsn,
        environment=settings.env,
        traces_sample_rate=settings.sentry_traces_sample_rate,
        integrations=integrations,
        send_default_pii=False,
    )
    log.info("Sentry observability enabled")
    return True


def _import_otlp_exporter():
    try:
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

        return OTLPSpanExporter
    except ImportError:
        from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter

        return OTLPSpanExporter


def init_otel(app: FastAPI | None, settings: Settings, engine: Any = None) -> bool:
    endpoint = (settings.otel_exporter_otlp_endpoint or "").strip()
    if not endpoint:
        return False
    try:
        from opentelemetry import trace
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor

        exporter_cls = _import_otlp_exporter()
    except ImportError:
        log.warning("OTEL_EXPORTER_OTLP_ENDPOINT is set but OpenTelemetry SDK packages are not installed; skipping OTel setup")
        return False

    resource = Resource.create(
        {
            "service.name": settings.otel_service_name,
            "deployment.environment": settings.env,
        }
    )
    provider = TracerProvider(resource=resource)
    provider.add_span_processor(BatchSpanProcessor(exporter_cls(endpoint=endpoint)))
    trace.set_tracer_provider(provider)

    if app is not None:
        try:
            from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

            FastAPIInstrumentor.instrument_app(app)
        except ImportError:
            pass

    if engine is not None:
        try:
            from opentelemetry.instrumentation.sqlalchemy import SQLAlchemyInstrumentor

            SQLAlchemyInstrumentor().instrument(engine=engine)
        except ImportError:
            pass

    log.info("OpenTelemetry tracing enabled (%s)", settings.otel_service_name)
    return True


def setup_observability(
    app: FastAPI | None = None,
    settings: Settings | None = None,
    engine: Any = None,
) -> dict[str, bool]:
    s = settings or get_settings()
    return {
        "sentry": init_sentry(s),
        "otel": init_otel(app, s, engine=engine),
    }
