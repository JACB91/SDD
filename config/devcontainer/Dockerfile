FROM mcr.microsoft.com/devcontainers/typescript-node:18

# Install .NET SDK 6.0 for .NET Framework tooling
RUN wget https://packages.microsoft.com/config/debian/12/packages-microsoft-prod.deb -O packages-microsoft-prod.deb     && dpkg -i packages-microsoft-prod.deb     && rm packages-microsoft-prod.deb     && apt-get update     && apt-get install -y dotnet-sdk-6.0

# Install Angular CLI globally
RUN npm install -g @angular/cli@latest

# Install Azure CLI B2C extension
RUN az extension add --name azure-ad-b2c

# Install Terraform
RUN wget -O- https://apt.releases.hashicorp.com/gpg | gpg --dearmor > /usr/share/keyrings/hashicorp-archive-keyring.gpg     && echo "deb [signed-by=/usr/share/keyrings/hashicorp-archive-keyring.gpg] https://apt.releases.hashicorp.com $(lsb_release -cs) main" > /etc/apt/sources.list.d/hashicorp.list     && apt-get update     && apt-get install -y terraform

# Shell aliases
RUN echo 'alias tf="terraform"' >> /home/node/.bashrc     && echo 'alias tfp="terraform plan"' >> /home/node/.bashrc     && echo 'alias tfa="terraform apply"' >> /home/node/.bashrc     && echo 'alias lint="npm run lint"' >> /home/node/.bashrc

USER node
