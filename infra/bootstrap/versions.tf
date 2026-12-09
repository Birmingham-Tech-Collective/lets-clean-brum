terraform {
  # 1.10+ for S3-native state locking (use_lockfile) in the environments that use this bucket.
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # The bootstrap creates the state bucket, so its own state can't live there yet. It stays in a
  # local terraform.tfstate (gitignored): keep that file safe, or see infra/README.md for moving it
  # into the bucket afterwards.
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = var.project
      ManagedBy = "terraform"
      Stack     = "bootstrap"
    }
  }
}
