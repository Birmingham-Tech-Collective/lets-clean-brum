terraform {
  # 1.11+: S3-native state locking (use_lockfile) became generally available in 1.11.
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }

  # Remote state in the bucket made by infra/bootstrap. The bucket name contains the AWS account
  # ID, so it's passed at init time rather than written here:
  #   terraform init -backend-config="bucket=<state_bucket_name output from bootstrap>"
  backend "s3" {
    key          = "envs/dev/terraform.tfstate"
    region       = "eu-west-2" # where the bootstrap made the bucket (its aws_region)
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

# CloudFront only accepts certificates from us-east-1 (domain.tf). Nothing else is made there.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}
