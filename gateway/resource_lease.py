"""Compatibility shim — implementation lives in gateway.tenancy."""
from gateway import tenancy as _t
globals().update({k: v for k, v in vars(_t).items() if not k.startswith('__')})
