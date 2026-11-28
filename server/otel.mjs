// Traces, metrics and logs to neon (jobe's self-hosted OTLP backend), loaded before the app:
//   node --import ./otel.mjs <app>        (start.sh)
// The same file is in every Node app on grizzly (tanks, books, jobevidz, ds-stats); keep them
// the same.
//
// On grizzly deployd sets the standard OTEL_* variables for every release (endpoint
// http://127.0.0.1:4318, OTEL_SERVICE_NAME, OTEL_RESOURCE_ATTRIBUTES with service.version =
// the commit) and the app's .env holds its neon write token as
// OTEL_EXPORTER_OTLP_HEADERS=Authorization=nnw_... Without the token this file does nothing.
// Log records go too where the app logs through pino or winston (joined to their spans);
// plain console output reaches neon through the journal (neon-ship).
//
// Instrumented: incoming and outgoing HTTP (http, undici/fetch), the web framework, Redis,
// MySQL and Node's runtime metrics. Not: health checks (deployd, panel and the 5-minute
// probes call them all day), fs, dns, net, and socket.io (a span per game message would
// bury everything else).

import { register } from 'node:module';

const enabled =
  (process.env.OTEL_EXPORTER_OTLP_HEADERS || '').trim() !== '' &&
  (process.env.OTEL_SDK_DISABLED || '').toLowerCase() !== 'true';

const UNTRACED = new Set(['/healthz', '/health', '/api/health']);

if (enabled) {
  // ES modules are only patched through a loader hook: Node's synchronous hooks where they
  // work (Node >= 26.0, 24.11.1), the deprecated off-thread module.register() otherwise
  const iitm = await import('import-in-the-middle/register-hooks.mjs');
  if (iitm.supportsSyncHooks()) iitm.register();
  else register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);

  const { NodeSDK } = await import('@opentelemetry/sdk-node');
  const { getNodeAutoInstrumentations } = await import('@opentelemetry/auto-instrumentations-node');
  const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-proto');
  const { OTLPMetricExporter } = await import('@opentelemetry/exporter-metrics-otlp-proto');
  const { PeriodicExportingMetricReader } = await import('@opentelemetry/sdk-metrics');
  const { OTLPLogExporter } = await import('@opentelemetry/exporter-logs-otlp-proto');
  const { BatchLogRecordProcessor } = await import('@opentelemetry/sdk-logs');

  // fastify's own instrumentation, in the apps that have it (books): route spans
  const extra = [];
  try {
    const { default: FastifyOtelInstrumentation } = await import('@fastify/otel');
    extra.push(
      new FastifyOtelInstrumentation({
        registerOnInitialization: true,
        ignorePaths: (opts) => UNTRACED.has(opts.url),
      }),
    );
  } catch (e) {
    if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e;
  }

  const sdk = new NodeSDK({
    // endpoint, headers, service name and resource attributes come from the environment
    traceExporter: new OTLPTraceExporter(),
    logRecordProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })],
    metricReaders: [
      new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: 60_000 }),
    ],
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-http': {
          ignoreIncomingRequestHook: (req) => UNTRACED.has((req.url || '').split('?')[0]),
        },
        // the route's span, not one per middleware (static files, body parsing...)
        '@opentelemetry/instrumentation-express': { ignoreLayersType: ['middleware'] },
        // Express 5 runs on `router`, whose instrumentation adds a span per layer on top
        '@opentelemetry/instrumentation-router': { enabled: false },
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-dns': { enabled: false },
        '@opentelemetry/instrumentation-net': { enabled: false },
        '@opentelemetry/instrumentation-socket.io': { enabled: false },
      }),
      ...extra,
    ],
  });
  sdk.start();

  // Flush what's buffered when the unit stops the app. A SIGTERM listener stops Node's
  // default exit, so exit here when the app has no SIGTERM handler of its own.
  process.once('SIGTERM', () => {
    const appHandles = process.listenerCount('SIGTERM') > 0;
    sdk.shutdown().catch(() => {}).finally(() => appHandles || process.exit(143));
  });
  process.once('beforeExit', () => sdk.shutdown().catch(() => {}));
}
