var ActionExecutor = Class.create();

ActionExecutor.prototype = {

    initialize: function() {
    },


    /**
     * Main entry point for executing an EAWA action.
     *
     * @param {String} action
     * @param {String} query
     * @param {Object} classification
     * @return {Object} standardized execution response
     */
    execute: function(action, query, classification) {

        // --------------------------------------------------
        // 1. Initialize standardized response
        // --------------------------------------------------

        var response = {
            success: false,
            action: action || '',
            message: '',
            recordSysId: '',
            recordNumber: ''
        };


        // --------------------------------------------------
        // 2. Validate action
        // --------------------------------------------------

        if (!action) {

            response.message =
                'No action was provided for execution.';

            return response;
        }


        // --------------------------------------------------
        // 3. Validate query
        // --------------------------------------------------

        if (!query || !query.trim()) {

            response.message =
                'No user request was provided.';

            return response;
        }


        query = query.trim();


        // --------------------------------------------------
        // 4. Validate classification
        // --------------------------------------------------

        if (!classification ||
            !classification.matched) {

            response.message =
                'A valid intent classification is required ' +
                'to execute this action.';

            return response;
        }


        // --------------------------------------------------
        // 5. Route action
        // --------------------------------------------------

        switch (action) {

            case 'CREATE_INCIDENT':

                return this._createIncident(
                    query,
                    classification
                );


            default:

                response.message =
                    'The requested action is not supported.';

                return response;
        }
    },


    /**
     * Create a ServiceNow Incident.
     *
     * @param {String} query
     * @param {Object} classification
     * @return {Object} standardized execution response
     */
    _createIncident: function(query, classification) {

        var response = {
            success: false,
            action: 'CREATE_INCIDENT',
            message: '',
            recordSysId: '',
            recordNumber: ''
        };


        // --------------------------------------------------
        // 1. Validate intent
        // --------------------------------------------------

        if (classification.intent !== 'incident') {

            response.message =
                'CREATE_INCIDENT requires an incident intent.';

            return response;
        }


        // --------------------------------------------------
        // 2. Validate target table
        // --------------------------------------------------

        if (classification.targetTable !== 'incident') {

            response.message =
                'The classification target is not the Incident table.';

            return response;
        }


        try {

            // --------------------------------------------------
            // 3. Create Incident record
            // --------------------------------------------------

            var incidentGR =
                new GlideRecord('incident');

            incidentGR.initialize();


            // --------------------------------------------------
            // 4. Caller
            //
            // Derive caller from the authenticated ServiceNow
            // session instead of trusting client-provided data.
            // --------------------------------------------------

            incidentGR.setValue(
                'caller_id',
                gs.getUserID()
            );


            // --------------------------------------------------
            // 5. Short description
            // --------------------------------------------------

            incidentGR.setValue(
                'short_description',
                query.substring(0, 160)
            );


            // --------------------------------------------------
            // 6. Description
            //
            // For the MVP, preserve the original user query.
            // We can generate richer descriptions later.
            // --------------------------------------------------

            incidentGR.setValue(
                'description',
                query
            );


            // --------------------------------------------------
            // 7. Assignment group
            //
            // Expected value: sys_id of the assignment group.
            // --------------------------------------------------

            if (classification.assignmentGroup) {

                incidentGR.setValue(
                    'assignment_group',
                    classification.assignmentGroup
                );
            }


            // --------------------------------------------------
            // 8. Category
            // --------------------------------------------------

            if (classification.category) {

                incidentGR.setValue(
                    'category',
                    classification.category
                );
            }


            // --------------------------------------------------
            // NOTE:
            //
            // Priority is intentionally NOT set directly here.
            // We will later model impact + urgency and allow
            // ServiceNow to determine Incident priority.
            // --------------------------------------------------


            // --------------------------------------------------
            // 9. Insert Incident
            // --------------------------------------------------

            var incidentSysId =
                incidentGR.insert();


            // --------------------------------------------------
            // 10. Validate creation
            // --------------------------------------------------

            if (!incidentSysId) {

                response.message =
                    'The Incident could not be created.';

                return response;
            }


            // --------------------------------------------------
            // 11. Build successful response
            // --------------------------------------------------

            response.success = true;

            response.message =
                'Incident created successfully.';

            response.recordSysId =
                incidentSysId.toString();

            response.recordNumber =
                incidentGR.getValue('number');


            return response;
        }

        catch (ex) {

            // --------------------------------------------------
            // 12. Handle execution failure
            // --------------------------------------------------

            gs.error(
                '[EAWA ActionExecutor] ' +
                'CREATE_INCIDENT failed: ' +
                ex.message
            );


            response.message =
                'An error occurred while creating the Incident.';

            return response;
        }
    },


    type: 'ActionExecutor'

};
