// ---------------------------------------------------------------
// Claims Transformation Helper
// .NET Framework 4.7-4.8
//
// Transforms raw SAML claims from Azure AD B2C into application
// claims with proper role mappings, formatting, and caching.
// ---------------------------------------------------------------

using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading;

namespace SDD.Backend.Helpers
{
    /// <summary>
    /// Transforms SAML claims into application domain claims.
    /// Handles B2C claim type mapping, role assignment, value formatting,
    /// and lightweight in-memory user profile caching.
    /// </summary>
    public class ClaimsTransformation
    {
        private readonly Middleware.Saml2AuthenticationOptions _options;

        /// <summary>
        /// Thread-safe cache for user profile data keyed by object ID (oid).
        /// The cache entry stores the claims and the timestamp when they were cached.
        /// </summary>
        private static readonly ConcurrentDictionary<string, CacheEntry> _profileCache =
            new ConcurrentDictionary<string, CacheEntry>();

        /// <summary>Cache duration (sliding) — 30 minutes</summary>
        private static readonly TimeSpan CacheDuration = TimeSpan.FromMinutes(30);

        /// <summary>
        /// Maps B2C SAML claim types to standard .NET claim types and
        /// application-specific claim types.
        /// </summary>
        private static readonly Dictionary<string, string> ClaimTypeMapping = new Dictionary<string, string>
        {
            // Object identifier (B2C user immutable ID)
            { "http://schemas.microsoft.com/identity/claims/objectidentifier", ClaimTypes.NameIdentifier },
            { "objectidentifier", ClaimTypes.NameIdentifier },

            // Display name
            { "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name", ClaimTypes.Name },
            { "name", ClaimTypes.Name },

            // Given name (first name)
            { "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname", ClaimTypes.GivenName },
            { "given_name", ClaimTypes.GivenName },

            // Surname (last name)
            { "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname", ClaimTypes.Surname },
            { "family_name", ClaimTypes.Surname },

            // Email address
            { "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress", ClaimTypes.Email },
            { "emails", ClaimTypes.Email },
            { "email", ClaimTypes.Email },

            // B2C tenant ID
            { "http://schemas.microsoft.com/identity/claims/tenantid", "tenant_id" },
            { "tid", "tenant_id" },

            // Trust Framework Policy (the B2C policy that was executed)
            { "http://schemas.microsoft.com/identity/claims/identityprovider", "identity_provider" },
            { "tfp", "b2c_policy" },

            // User's roles (extension attribute in B2C)
            { "extension_Roles", ClaimTypes.Role },
        };

        public ClaimsTransformation(Middleware.Saml2AuthenticationOptions options)
        {
            _options = options ?? throw new ArgumentNullException(nameof(options));
        }

        /// <summary>
        /// Transforms a collection of SAML claims into application claims.
        /// </summary>
        /// <param name="samlClaims">Raw claims from the SAML response.</param>
        /// <returns>Transformed and enriched claim collection.</returns>
        public IEnumerable<Claim> Transform(IEnumerable<Claim> samlClaims)
        {
            if (samlClaims == null)
                return Enumerable.Empty<Claim>();

            var claimList = samlClaims.ToList();

            // 1. Map claim types using our mapping table
            var mappedClaims = MapClaimTypes(claimList);

            // 2. Extract and format role claims
            var roleClaims = ExtractRoles(claimList);

            // 3. Build composite / derived claims
            var derivedClaims = BuildDerivedClaims(claimList);

            // 4. Merge all claims, deduplicating by type+value
            var allClaims = mappedClaims
                .Concat(roleClaims)
                .Concat(derivedClaims)
                .GroupBy(c => new { c.Type, c.Value })
                .Select(g => g.First())
                .ToList();

            // 5. Update the profile cache
            UpdateProfileCache(allClaims);

            return allClaims;
        }

        /// <summary>
        /// Maps B2C-specific claim types to standard application claim types.
        /// </summary>
        private static List<Claim> MapClaimTypes(List<Claim> claims)
        {
            var mapped = new List<Claim>();

            foreach (var claim in claims)
            {
                if (ClaimTypeMapping.TryGetValue(claim.Type, out var mappedType))
                {
                    mapped.Add(new Claim(mappedType, claim.Value, claim.ValueType, claim.Issuer));
                }
                else
                {
                    // Pass through unmapped claims as-is
                    mapped.Add(claim);
                }
            }

            return mapped;
        }

        /// <summary>
        /// Extracts and normalizes role claims from the SAML assertion.
        /// B2C may send roles as a comma-separated string in extension_Roles
        /// or as individual claims.
        /// </summary>
        private static List<Claim> ExtractRoles(List<Claim> claims)
        {
            var roleClaims = new List<Claim>();

            // Look for role claims in multiple possible formats
            var roleCandidates = claims
                .Where(c =>
                    c.Type.Equals("extension_Roles", StringComparison.OrdinalIgnoreCase) ||
                    c.Type.Equals(ClaimTypes.Role, StringComparison.OrdinalIgnoreCase) ||
                    c.Type.Contains("role", StringComparison.OrdinalIgnoreCase))
                .ToList();

            foreach (var candidate in roleCandidates)
            {
                var value = candidate.Value?.Trim();
                if (string.IsNullOrEmpty(value))
                    continue;

                // Roles may be comma, semicolon, or space delimited
                var roles = value.Split(
                    new[] { ',', ';', '|' },
                    StringSplitOptions.RemoveEmptyEntries);

                foreach (var role in roles)
                {
                    var normalizedRole = NormalizeRoleName(role);
                    if (!string.IsNullOrWhiteSpace(normalizedRole))
                    {
                        roleClaims.Add(new Claim(
                            ClaimTypes.Role,
                            normalizedRole,
                            ClaimValueTypes.String,
                            candidate.Issuer));
                    }
                }
            }

            // If no roles found, assign a default "User" role
            if (roleClaims.Count == 0)
            {
                roleClaims.Add(new Claim(ClaimTypes.Role, "User"));
            }

            return roleClaims;
        }

        /// <summary>
        /// Builds derived/composite claims based on the available SAML claims.
        /// </summary>
        private static List<Claim> BuildDerivedClaims(List<Claim> claims)
        {
            var derived = new List<Claim>();

            // --- Full display name ---
            var givenName = claims.FirstOrDefault(c =>
                c.Type.Equals(ClaimTypes.GivenName, StringComparison.OrdinalIgnoreCase) ||
                c.Type.Equals("given_name", StringComparison.OrdinalIgnoreCase))?.Value;

            var surname = claims.FirstOrDefault(c =>
                c.Type.Equals(ClaimTypes.Surname, StringComparison.OrdinalIgnoreCase) ||
                c.Type.Equals("family_name", StringComparison.OrdinalIgnoreCase))?.Value;

            if (!string.IsNullOrWhiteSpace(givenName) || !string.IsNullOrWhiteSpace(surname))
            {
                var displayName = string.Join(" ", new[] { givenName, surname }
                    .Where(s => !string.IsNullOrWhiteSpace(s)));

                derived.Add(new Claim("display_name", displayName));
            }

            // --- Authentication timestamp ---
            derived.Add(new Claim(
                "auth_time",
                DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(),
                ClaimValueTypes.Integer64));

            // --- Authentication method ---
            derived.Add(new Claim("auth_method", "saml2_b2c"));

            return derived;
        }

        /// <summary>
        /// Normalizes a role name: trims, title-cases, and removes internal
        /// whitespace.
        /// </summary>
        private static string NormalizeRoleName(string rawRole)
        {
            var trimmed = rawRole.Trim();
            if (string.IsNullOrWhiteSpace(trimmed))
                return string.Empty;

            // Title case: first letter upper, rest lower
            if (trimmed.Length > 1)
            {
                trimmed = char.ToUpperInvariant(trimmed[0]) + trimmed.Substring(1).ToLowerInvariant();
            }
            else
            {
                trimmed = trimmed.ToUpperInvariant();
            }

            return trimmed;
        }

        /// <summary>
        /// Updates the in-memory profile cache for the authenticated user.
        /// </summary>
        private static void UpdateProfileCache(List<Claim> claims)
        {
            var oidClaim = claims.FirstOrDefault(c =>
                c.Type == ClaimTypes.NameIdentifier);

            if (oidClaim == null)
                return;

            var entry = new CacheEntry
            {
                Claims = claims,
                CachedAt = DateTimeOffset.UtcNow,
            };

            _profileCache.AddOrUpdate(oidClaim.Value, entry, (_, __) => entry);
        }

        /// <summary>
        /// Retrieves cached user profile claims by object ID, if still valid.
        /// </summary>
        public static List<Claim>? GetCachedProfile(string objectId)
        {
            if (_profileCache.TryGetValue(objectId, out var entry))
            {
                if (DateTimeOffset.UtcNow - entry.CachedAt <= CacheDuration)
                {
                    return entry.Claims;
                }
                // Expired — remove
                _profileCache.TryRemove(objectId, out _);
            }

            return null;
        }

        /// <summary>
        /// Clears the entire profile cache. Useful on app pool recycle.
        /// </summary>
        public static void ClearCache()
        {
            _profileCache.Clear();
        }

        /// <summary>
        /// Replaces {key} placeholders in a string with claim values.
        /// Useful for dynamic configuration based on user claims.
        /// </summary>
        public static string InterpolateClaimValues(
            string template,
            IEnumerable<Claim> claims)
        {
            if (string.IsNullOrEmpty(template))
                return template;

            var result = template;
            var claimDict = claims
                .GroupBy(c => c.Type)
                .ToDictionary(g => g.Key, g => g.First().Value);

            foreach (var kvp in claimDict)
            {
                var placeholder = $"{{{kvp.Key}}}";
                result = result.Replace(placeholder, kvp.Value);
            }

            return result;
        }

        // ---------------------------------------------------------------
        // Cache entry
        // ---------------------------------------------------------------

        private class CacheEntry
        {
            public List<Claim> Claims { get; set; } = new List<Claim>();
            public DateTimeOffset CachedAt { get; set; }
        }
    }
}