# Report photos: a private S3 bucket the API writes to and CloudFront reads from (the distribution
# in frontend.tf serves it at /photos/*). Nobody can read the bucket directly. Uploads go through
# the API, which resizes them and strips their metadata first, so the bucket needs no CORS setup.
#
# Keys (backend/app/infrastructure/photo_storage.py):
#   staged/<photo_id>.jpg                 an upload not yet attached to a report (private; the API only)
#   photos/<report_id>/<photo_id>.jpg     a report's photo (public through CloudFront)

resource "aws_s3_bucket" "photos" {
  # The account ID keeps the name globally unique.
  bucket = "${local.name_prefix}-photos-${local.account_id}"
  # Off by default: these are people's uploads. Deleting the bucket with photos in it should be a
  # deliberate step (set photos_force_destroy, or empty it first).
  force_destroy = var.photos_force_destroy
}

resource "aws_s3_bucket_public_access_block" "photos" {
  bucket                  = aws_s3_bucket.photos.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "photos" {
  bucket = aws_s3_bucket.photos.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# SSE-S3 (AES256): free, and what S3 does by default anyway; this makes it explicit.
resource "aws_s3_bucket_server_side_encryption_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Deliberately no versioning: deleting a photo (or a report) must really delete it, so a takedown
# can't be undone by an old version lingering. The Reports table has point-in-time recovery; the
# photos are the one thing that isn't backed up.
resource "aws_s3_bucket_lifecycle_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id

  # An upload that was never attached to a report (the person left the form) is cleared after a
  # day. S3 runs lifecycle rules once a day at midnight UTC, so it can live 24 to 48 hours; nothing
  # may rely on exactly 24.
  rule {
    id     = "expire-staged-uploads"
    status = "Enabled"

    filter {
      prefix = "staged/"
    }

    expiration {
      days = 1
    }
  }

  rule {
    id     = "abort-incomplete-multipart-uploads"
    status = "Enabled"

    filter {}

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

resource "aws_cloudfront_origin_access_control" "photos" {
  name                              = "${local.name_prefix}-photos"
  description                       = "CloudFront reads published report photos; nobody else can."
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Only this distribution may read objects, and only under photos/ (never the staged/ uploads),
# with no listing, no writing and no public access. (The API's role is a same-account principal,
# granted by its own IAM policy in lambda.tf, so it needs nothing here.)
data "aws_iam_policy_document" "photos_bucket" {
  statement {
    sid       = "CloudFrontReadPublishedPhotos"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.photos.arn}/photos/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.web.arn]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.photos.arn, "${aws_s3_bucket.photos.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "photos" {
  bucket = aws_s3_bucket.photos.id
  policy = data.aws_iam_policy_document.photos_bucket.json

  depends_on = [aws_s3_bucket_public_access_block.photos]
}
