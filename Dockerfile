FROM nginx:alpine
COPY index.html /usr/share/nginx/html/index.html
COPY favicon.svg /usr/share/nginx/html/favicon.svg
COPY robots.txt /usr/share/nginx/html/robots.txt
COPY sitemap.xml /usr/share/nginx/html/sitemap.xml
COPY llms.txt /usr/share/nginx/html/llms.txt
EXPOSE 80

COPY business-demo.html /usr/share/nginx/html/business-demo.html

COPY auth.html /usr/share/nginx/html/auth.html
COPY reset-password.html /usr/share/nginx/html/reset-password.html

COPY studio.html /usr/share/nginx/html/studio.html
