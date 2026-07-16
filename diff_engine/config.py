"""配置加载：config.yaml 是唯一的阈值来源。"""

import os

import yaml

_CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.yaml")
_cache = None


def load_config(path=None):
    """加载引擎配置；不传 path 时读模块目录下的 config.yaml（进程内缓存）。"""
    global _cache
    if path is None and _cache is not None:
        return _cache
    with open(path or _CONFIG_PATH, encoding="utf-8") as f:
        cfg = yaml.safe_load(f)
    if path is None:
        _cache = cfg
    return cfg
