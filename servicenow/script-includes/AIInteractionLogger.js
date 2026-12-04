var AIInteractionLogger = Class.create();

AIInteractionLogger.prototype = {

    initialize: function() {},


    /**
     * Creates a new AI Interaction record.
     *
     * @param {Object} interactionData
     * @return {String} sys_id of created interaction
     */
    logInteraction: function(interactionData) {
        try {
            return this._insertInteraction(interactionData);
        }
        catch (error) {
            return '';
        }
    },

    _insertInteraction: function(interactionData) {

        // --------------------------------------------------
        // 1. Validate input
        // --------------------------------------------------

        if (!interactionData) {
            gs.error(
                'AIInteractionLogger: No interaction data provided.'
            );

            return '';
        }


        // --------------------------------------------------
        // 2. Create AI Interaction record
        // --------------------------------------------------

        var interactionGR = new GlideRecord(
            'x_2065059_enterp_0_ai_interaction'
        );

        interactionGR.initialize();


        // --------------------------------------------------
        // 3. Store User Query
        // --------------------------------------------------

        if (interactionData.userQuery) {

            interactionGR.setValue(
                'user_query',
                interactionData.userQuery
            );

        }


        // --------------------------------------------------
        // 4. Store Intent
        // --------------------------------------------------

        if (interactionData.intent) {

            interactionGR.setValue(
                'intent',
                interactionData.intent
            );

        }


        // --------------------------------------------------
        // 5. Store Confidence Score
        // --------------------------------------------------

        if (interactionData.confidence !== undefined &&
            interactionData.confidence !== null) {

            interactionGR.setValue(
                'confidence_score',
                interactionData.confidence
            );

        }


        // --------------------------------------------------
        // 6. Store Action Taken
        // --------------------------------------------------

        if (interactionData.actionTaken) {

            interactionGR.setValue(
                'action_taken',
                interactionData.actionTaken
            );

        }


        // --------------------------------------------------
        // 7. Store AI Response
        // --------------------------------------------------

        if (interactionData.aiResponse) {

            interactionGR.setValue(
                'ai_response',
                interactionData.aiResponse
            );

        }


        // --------------------------------------------------
        // 8. Store Status
        // --------------------------------------------------

        if (interactionData.status) {

            interactionGR.setValue(
                'status',
                interactionData.status
            );

        }


        // --------------------------------------------------
        // 9. Store User
        //
        // If a user sys_id is provided, use it.
        // Otherwise, associate the interaction
        // with the currently logged-in user.
        // --------------------------------------------------

        if (interactionData.user) {

            interactionGR.setValue(
                'user',
                interactionData.user
            );

        } else {

            interactionGR.setValue(
                'user',
                gs.getUserID()
            );

        }


        // --------------------------------------------------
        // 10. Store Related Incident
        // --------------------------------------------------

        if (interactionData.relatedIncident) {

            interactionGR.setValue(
                'related_incident',
                interactionData.relatedIncident
            );

        }


        // --------------------------------------------------
        // 11. Store Related Request
        // --------------------------------------------------

        if (interactionData.relatedRequest) {

            interactionGR.setValue(
                'related_request',
                interactionData.relatedRequest
            );

        }


        // --------------------------------------------------
        // 12. Insert the record
        // --------------------------------------------------

        this._setTelemetry(interactionGR, interactionData);
        var interactionSysId =
            interactionGR.insert();


        // --------------------------------------------------
        // 13. Return created record sys_id
        // --------------------------------------------------

        if (interactionSysId) {

            return interactionSysId;

        }


        // --------------------------------------------------
        // 14. Log failure
        // --------------------------------------------------

        gs.error(
            'AIInteractionLogger: Failed to create AI Interaction record.'
        );

        return '';
    },

    updateInteraction: function(interactionSysId, interactionData) {
        try {
            return this._updateInteraction(interactionSysId, interactionData);
        }
        catch (error) {
            return false;
        }
    },

    _updateInteraction: function(interactionSysId, interactionData) {

        // --------------------------------------------------
        // 1. Validate input
        // --------------------------------------------------

        if (!interactionSysId) {

            gs.error(
                'AIInteractionLogger: Interaction Sys ID is required.'
            );

            return false;
        }


        if (!interactionData) {

            gs.error(
                'AIInteractionLogger: No update data provided.'
            );

            return false;
        }


        // --------------------------------------------------
        // 2. Retrieve AI Interaction record
        // --------------------------------------------------

        var interactionGR = new GlideRecord(
            'x_2065059_enterp_0_ai_interaction'
        );


        if (!interactionGR.get(interactionSysId)) {

            gs.error(
                'AIInteractionLogger: AI Interaction record not found: ' +
                interactionSysId
            );

            return false;
        }


        // --------------------------------------------------
        // 3. Update Intent
        // --------------------------------------------------

        if (interactionData.intent !== undefined &&
            interactionData.intent !== null) {

            interactionGR.setValue(
                'intent',
                interactionData.intent
            );

        }


        // --------------------------------------------------
        // 4. Update Confidence Score
        // --------------------------------------------------

        if (interactionData.confidence !== undefined &&
            interactionData.confidence !== null) {

            interactionGR.setValue(
                'confidence_score',
                interactionData.confidence
            );

        }


        // --------------------------------------------------
        // 5. Update Action Taken
        // --------------------------------------------------

        if (interactionData.actionTaken !== undefined &&
            interactionData.actionTaken !== null) {

            interactionGR.setValue(
                'action_taken',
                interactionData.actionTaken
            );

        }


        // --------------------------------------------------
        // 6. Update AI Response
        // --------------------------------------------------

        if (interactionData.aiResponse !== undefined &&
            interactionData.aiResponse !== null) {

            interactionGR.setValue(
                'ai_response',
                interactionData.aiResponse
            );

        }


        // --------------------------------------------------
        // 7. Update Status
        // --------------------------------------------------

        if (interactionData.status !== undefined &&
            interactionData.status !== null) {

            interactionGR.setValue(
                'status',
                interactionData.status
            );

        }


        // --------------------------------------------------
        // 8. Update Related Incident
        // --------------------------------------------------

        if (interactionData.relatedIncident !== undefined &&
            interactionData.relatedIncident !== null) {

            interactionGR.setValue(
                'related_incident',
                interactionData.relatedIncident
            );

        }


        // --------------------------------------------------
        // 9. Update Related Request
        // --------------------------------------------------

        if (interactionData.relatedRequest !== undefined &&
            interactionData.relatedRequest !== null) {

            interactionGR.setValue(
                'related_request',
                interactionData.relatedRequest
            );

        }


        // --------------------------------------------------
        // 10. Save changes
        // --------------------------------------------------

        this._setTelemetry(interactionGR, interactionData);
        var updatedSysId = interactionGR.update();


        // --------------------------------------------------
        // 11. Return result
        // --------------------------------------------------

        if (updatedSysId) {

            return true;

        }


        gs.error(
            'AIInteractionLogger: Failed to update AI Interaction record.'
        );

        return false;
    },


    _setTelemetry: function(record, interactionData) {
        var fields = {
            path: 'path',
            latencyMs: 'latency_ms',
            inputTokens: 'input_tokens',
            outputTokens: 'output_tokens',
            model: 'model'
        };
        Object.keys(fields).forEach(function(key) {
            var value = interactionData[key];
            if (value !== undefined && value !== null) {
                record.setValue(fields[key], value);
            }
        });
    },

    type: 'AIInteractionLogger'

};
