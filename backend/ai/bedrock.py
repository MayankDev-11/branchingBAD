"""Shared configuration for calls to Bedrock Runtime."""

import os


def new_bedrock_client(*, read_timeout: int):
    from boto3 import client
    from botocore.config import Config

    region = os.environ.get("AWS_REGION", "").strip()
    region = region or os.environ.get("AWS_DEFAULT_REGION", "").strip() or "ap-south-1"
    return client("bedrock-runtime", region_name=region, config=Config(
        connect_timeout=5, read_timeout=read_timeout, retries={"total_max_attempts": 2},
    ))
