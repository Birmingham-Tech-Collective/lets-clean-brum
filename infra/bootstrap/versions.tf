terraform {
  # 1.11+: S3-native state locking (use_lockfile) became generally available in 1.11.
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # The bootstrap creates the state bucket, so its own state can't live there yet. It stays in a
  # local terraform.tfstate (gitignored) for the first apply; infra/README.md step 2 then moves it
  # into the bucket, using backend.tf.example.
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
