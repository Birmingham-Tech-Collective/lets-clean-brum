# The address notification emails come from. SES emails a verification link to it when this is
# first applied: until someone clicks it, sending fails.
#
# A new SES account is in the *sandbox*: it can only send to addresses that are themselves
# verified, up to 200 a day. To email the public, request production access (SES console →
# Account dashboard → Request production access). See infra/README.md.
resource "aws_sesv2_email_identity" "notify" {
  email_identity = var.notify_from_email
}
