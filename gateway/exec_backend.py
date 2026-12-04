"""Compatibility shim — implementation lives in gateway.exec_domain."""
from gateway import exec_domain as _d
globals().update({k: v for k, v in vars(_d).items() if not k.startswith('__')})
