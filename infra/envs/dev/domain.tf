# The site's own address, e.g. letscleanbrum.birminghamtechcollective.org, instead of only the
# generated *.cloudfront.net one. Optional, and switched on in two steps so an apply never sits
# waiting for DNS (see "Custom domain" in infra/README.md):
#
#   1. site_domain = "<domain>": request a certificate. The site_domain_dns_records output lists
#      the two records to add wherever the domain's DNS is managed.
#   2. use_site_domain = true, once ACM shows the certificate as Issued: CloudFront answers on the
#      domain (frontend.tf) and it becomes the site's address (local.site_url in main.tf).
#
# The DNS stays where it is: no Route 53 hosted zone, so no monthly charge. Public ACM
# certificates are free and renew themselves while the certificate-check record stays in place.

# CloudFront only uses certificates from us-east-1, whatever region the rest of the app is in.
resource "aws_acm_certificate" "site" {
  count    = var.site_domain != "" ? 1 : 0
  provider = aws.us_east_1

  domain_name       = var.site_domain
  validation_method = "DNS"

  # If the domain changes, CloudFront moves to the new certificate before the old one goes.
  lifecycle {
    create_before_destroy = true
  }
}

# Makes no change in AWS: it waits until the certificate is issued, so CloudFront is never given
# one that isn't. With the DNS record already in place (step 2) that takes seconds; if it isn't,
# the apply fails after 10 minutes rather than hanging.
resource "aws_acm_certificate_validation" "site" {
  count    = var.use_site_domain ? 1 : 0
  provider = aws.us_east_1

  certificate_arn = aws_acm_certificate.site[0].arn

  timeouts {
    create = "10m"
  }
}
