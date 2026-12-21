# Relay staging on AWS, UAE region (me-central-1). Apply needs the owner's AWS account:
#   terraform init && terraform apply -var 'domain=staging.example.com'
terraform {
  required_version = ">= 1.10"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
  # Remote state: create the bucket once, then uncomment.
  # backend "s3" {
  #   bucket       = "relay-tfstate"
  #   key          = "staging.tfstate"
  #   region       = "me-central-1"
  #   use_lockfile = true
  # }
}

provider "aws" {
  region = var.region
  default_tags { tags = { project = "relay", env = "staging" } }
}

variable "region" { default = "me-central-1" }
variable "domain" { description = "Public host name for staging, e.g. staging.relay.example" }
variable "certificate_arn" {
  description = "ACM certificate for var.domain in var.region"
  default     = ""
}
variable "image_tag" { default = "latest" }
variable "backup_retention_days" { default = 14 }

locals {
  name = "relay-staging"
  azs  = ["${var.region}a", "${var.region}b"]
}

data "aws_caller_identity" "me" {}
