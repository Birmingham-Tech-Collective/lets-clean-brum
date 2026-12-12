# The frontend: built files in a private S3 bucket (and report photos, see photos.tf), served over HTTPS by CloudFront.
# Nobody can read the bucket directly; only this CloudFront distribution can (origin access control).

# AWS-managed policies: long caching for the hashed build files, and standard security headers.
data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_response_headers_policy" "security_headers" {
  name = "Managed-SecurityHeadersPolicy"
}

resource "aws_s3_bucket" "web" {
  # The account ID keeps the name globally unique.
  bucket        = "${local.name_prefix}-web-${local.account_id}"
  force_destroy = true # it only holds build output, which CI can upload again
}

resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = aws_s3_bucket.web.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "web" {
  bucket = aws_s3_bucket.web.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "web" {
  bucket = aws_s3_bucket.web.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "${local.name_prefix}-web"
  description                       = "CloudFront reads the frontend bucket; nobody else can."
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# The app does its own routing (/events/abc, /organise, /admin): there's no file at those paths.
# This rewrites requests for paths without a file extension to /index.html, so a reload or a
# shared link opens the app. Paths with an extension (/assets/app-1a2b.js) are left alone, so a
# missing file is a real error rather than HTML pretending to be JavaScript. CloudFront Functions
# are free for the first 2 million requests a month.
resource "aws_cloudfront_function" "spa_routes" {
  name    = "${local.name_prefix}-spa-routes"
  runtime = "cloudfront-js-2.0"
  comment = "Serve index.html for app routes"
  publish = true
  code    = file("${path.module}/spa_routes.js")
}

resource "aws_cloudfront_distribution" "web" {
  enabled             = true
  comment             = "${local.name_prefix} frontend"
  default_root_object = "index.html"
  http_version        = "http2and3"
  is_ipv6_enabled     = true
  # Edge locations in Europe and North America only: the cheapest price class, and the users are
  # in Birmingham.
  price_class = "PriceClass_100"

  origin {
    origin_id                = "web-bucket"
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  # Report photos come from their own bucket. Requests for /photos/<report>/<photo>.jpg go to it
  # as they are (the keys are photos/...), and the SPA rewrite below is not attached here, so a
  # missing photo is a plain error rather than index.html. (No compression: they're JPEGs.)
  origin {
    origin_id                = "photos-bucket"
    domain_name              = aws_s3_bucket.photos.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.photos.id
  }

  # Managed-CachingOptimized has a minimum TTL of 1 second and honours the origin's Cache-Control
  # max-age within its minimum and maximum, so the API's `public, max-age=3600` on each photo is
  # respected: edges and browsers keep a photo for an hour, which is also how long a deleted
  # photo can linger (infra/README.md has the urgent-takedown steps).
  ordered_cache_behavior {
    path_pattern               = "photos/*"
    target_origin_id           = "photos-bucket"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security_headers.id
  }

  default_cache_behavior {
    target_origin_id           = "web-bucket"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security_headers.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa_routes.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # The site's own domain, once use_site_domain is on (domain.tf). The *.cloudfront.net address
  # keeps working either way.
  aliases = var.use_site_domain ? [var.site_domain] : []

  # The free *.cloudfront.net certificate, or the domain's ACM certificate. SNI is free (a
  # dedicated IP costs $600 a month), and every browser in use supports it.
  viewer_certificate {
    cloudfront_default_certificate = var.use_site_domain ? null : true
    acm_certificate_arn            = var.use_site_domain ? aws_acm_certificate_validation.site[0].certificate_arn : null
    ssl_support_method             = var.use_site_domain ? "sni-only" : null
    minimum_protocol_version       = var.use_site_domain ? "TLSv1.2_2021" : null
  }
}

# Only this distribution may read objects (no listing, no writing, no public access).
data "aws_iam_policy_document" "web_bucket" {
  statement {
    sid       = "CloudFrontReadOnly"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.web.arn}/*"]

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
    resources = [aws_s3_bucket.web.arn, "${aws_s3_bucket.web.arn}/*"]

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

resource "aws_s3_bucket_policy" "web" {
  bucket = aws_s3_bucket.web.id
  policy = data.aws_iam_policy_document.web_bucket.json

  depends_on = [aws_s3_bucket_public_access_block.web]
}
